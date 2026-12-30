from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

import httpx
import psutil

from .config import (
    DEFAULT_PROTECTED_IDS,
    DOCKER_SOCK,
    HOME_DIR,
    PM2_NODE,
    PM2_SCRIPT,
    REPO_ROOT,
    REPOS_DIR,
    SYSTEMD_INFRA_ALLOWLIST,
    load_overrides,
    user_systemd_env,
)

SERVICE_CACHE_PATH = REPO_ROOT / "service_cache.json"


def format_ports(ports: list[int]) -> str:
    uniq = sorted({p for p in ports if isinstance(p, int) and 0 < p < 65536})
    if not uniq:
        return ""
    if len(uniq) == 1:
        return f"端口{uniq[0]}"
    # Compress consecutive ranges cleanly, e.g. 7890-7893
    ranges: list[str] = []
    start = prev = uniq[0]
    for p in uniq[1:]:
        if p == prev + 1:
            prev = p
        else:
            ranges.append(str(start) if start == prev else f"{start}-{prev}")
            start = prev = p
    ranges.append(str(start) if start == prev else f"{start}-{prev}")
    if len(ranges) == 1:
        return f"端口{ranges[0]}"
    return "端口" + ", ".join(ranges[:2])


def _pid_tree_ports(root_pid: int | None, port_map: dict[int, set[int]]) -> list[int]:
    if not root_pid or root_pid <= 0:
        return []
    found: set[int] = set(port_map.get(root_pid, set()))
    try:
        proc = psutil.Process(root_pid)
        for child in proc.children(recursive=True):
            found.update(port_map.get(child.pid, set()))
    except Exception:
        pass
    return sorted(found)


def _pid_tree_rss(root_pid: int | None) -> int:
    if not root_pid or root_pid <= 0:
        return 0
    total = 0
    try:
        proc = psutil.Process(root_pid)
        total += proc.memory_info().rss
        for child in proc.children(recursive=True):
            try:
                total += child.memory_info().rss
            except Exception:
                continue
    except Exception:
        pass
    return total


def _build_pid_port_map() -> dict[int, set[int]]:
    mapping: dict[int, set[int]] = {}
    try:
        for conn in psutil.net_connections(kind="inet"):
            if conn.status == psutil.CONN_LISTEN and conn.pid and conn.laddr:
                mapping.setdefault(conn.pid, set()).add(conn.laddr.port)
    except Exception:
        pass
    return mapping


def _parse_nginx_config() -> tuple[dict[int, str], list[dict[str, str]], dict[str, tuple[str, int]]]:
    routes: dict[int, str] = {}
    proxy_rules: list[dict[str, str]] = []
    by_name: dict[str, tuple[str, int]] = {}
    seen_rules: set[tuple[str, str]] = set()
    files: list[Path] = []
    sites_dir = Path("/etc/nginx/sites-enabled")
    snippets_dir = Path("/etc/nginx/snippets")
    if sites_dir.exists():
        files.extend(p for p in sites_dir.iterdir() if p.is_file() or p.is_symlink())
    if snippets_dir.exists():
        files.extend(p for p in snippets_dir.glob("*.conf") if p.is_file())

    loc_re = re.compile(r"location\s+(?:=\s*|\^~\s*|~\*?\s*)?(/[^\s{]*)\s*\{")
    proxy_port_re = re.compile(r"proxy_pass\s+https?://[^/:;\s]+:(\d+)")
    proxy_full_re = re.compile(r"proxy_pass\s+([^;\s]+)")

    for f in sorted(files, key=lambda p: p.name):
        try:
            text = f.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        cur_loc: str | None = None
        depth = 0
        loc_depth = -1
        stem = f.stem.lower()
        for raw in text.splitlines():
            line = raw.split("#", 1)[0].strip()
            if not line:
                continue
            m_loc = loc_re.search(line)
            if m_loc:
                cur_loc = m_loc.group(1)
                loc_depth = depth + line.count("{") - line.count("}")
            m_full = proxy_full_re.search(line)
            if m_full and cur_loc:
                target = m_full.group(1)
                key = (cur_loc, target)
                if key not in seen_rules:
                    seen_rules.add(key)
                    proxy_rules.append({"location": cur_loc, "target": target})
            m_proxy = proxy_port_re.search(line)
            if m_proxy and cur_loc:
                port = int(m_proxy.group(1))
                # Skip static/subpath duplicates if a cleaner main route already exists
                prev = routes.get(port)
                if not prev or (len(cur_loc) < len(prev) and not cur_loc.endswith("static/")):
                    routes[port] = cur_loc
                if f.parent == snippets_dir:
                    prev_bn = by_name.get(stem)
                    if not prev_bn or (len(cur_loc) < len(prev_bn[0]) and not cur_loc.endswith("static/")):
                        by_name[stem] = (cur_loc, port)
            depth += line.count("{") - line.count("}")
            if loc_depth != -1 and depth < loc_depth:
                cur_loc = None
                loc_depth = -1
    return routes, proxy_rules, by_name


class DiscoveryEngine:
    def __init__(self) -> None:
        self._nginx_mtime = 0.0
        self._nginx_routes: dict[int, str] = {}
        self._nginx_proxy_rules: list[dict[str, str]] = []
        self._nginx_by_name: dict[str, tuple[str, int]] = {}
        self._last_result: dict[str, Any] | None = None
        self._last_scan_mono = 0.0
        self._docker_mem_cache: dict[str, tuple[float, int]] = {}
        self._last_known_route: dict[str, str] = {}
        self._last_known_ports: dict[str, list[int]] = {}
        self._load_service_cache()
        self._lock = asyncio.Lock()

    def _load_service_cache(self) -> None:
        if not SERVICE_CACHE_PATH.exists():
            return
        try:
            raw = json.loads(SERVICE_CACHE_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                r = raw.get("routes")
                p = raw.get("ports")
                if isinstance(r, dict):
                    self._last_known_route = {str(k): str(v) for k, v in r.items() if v}
                if isinstance(p, dict):
                    self._last_known_ports = {
                        str(k): [int(x) for x in v if isinstance(x, int)]
                        for k, v in p.items()
                        if isinstance(v, list)
                    }
        except Exception:
            pass

    def _save_service_cache(self) -> None:
        try:
            tmp = SERVICE_CACHE_PATH.with_suffix(".json.tmp")
            payload = {"routes": self._last_known_route, "ports": self._last_known_ports}
            tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, SERVICE_CACHE_PATH)
        except Exception:
            pass

    def _get_nginx_routes(self) -> dict[int, str]:
        mtimes: list[float] = []
        for d in (Path("/etc/nginx/sites-enabled"), Path("/etc/nginx/snippets")):
            if d.exists():
                for p in d.iterdir():
                    try:
                        mtimes.append(p.stat().st_mtime)
                    except Exception:
                        pass
        max_mt = max(mtimes) if mtimes else 0.0
        if max_mt != self._nginx_mtime or not self._nginx_routes:
            self._nginx_routes, self._nginx_proxy_rules, self._nginx_by_name = _parse_nginx_config()
            self._nginx_mtime = max_mt
        return self._nginx_routes

    async def _scan_docker(self, nginx_routes: dict[int, str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        services: list[dict[str, Any]] = []
        meta = {"key": "docker", "label": "Docker Engine", "ok": False, "count": 0, "error": None}
        if not Path(DOCKER_SOCK).exists():
            meta["error"] = "docker.sock 不存在"
            return services, meta

        try:
            transport = httpx.AsyncHTTPTransport(uds=DOCKER_SOCK)
            async with httpx.AsyncClient(transport=transport, timeout=15.0, trust_env=False) as client:
                r = await client.get("http://docker/containers/json?all=1")
                r.raise_for_status()
                containers = r.json()

                now = time.monotonic()

                async def fetch_mem(cid: str, running: bool) -> int:
                    if not running:
                        return 0
                    cached = self._docker_mem_cache.get(cid)
                    if cached and (now - cached[0]) < 60.0:
                        return cached[1]
                    try:
                        sr = await client.get(f"http://docker/containers/{cid}/stats?stream=0", timeout=6.0)
                        if sr.status_code == 200:
                            mem = int(sr.json().get("memory_stats", {}).get("usage") or 0)
                            self._docker_mem_cache[cid] = (now, mem)
                            return mem
                    except Exception:
                        pass
                    return cached[1] if cached else 0

                mem_results = await asyncio.gather(
                    *(fetch_mem(c["Id"], c.get("State") == "running") for c in containers)
                )

                for c, mem_bytes in zip(containers, mem_results):
                    names = c.get("Names") or []
                    name = names[0].lstrip("/") if names else c["Id"][:12]
                    state = c.get("State") or "unknown"
                    status_text = c.get("Status") or state
                    health = "healthy" if "(healthy)" in status_text else ("unhealthy" if "(unhealthy)" in status_text else None)
                    ports = sorted({int(p["PublicPort"]) for p in (c.get("Ports") or []) if p.get("PublicPort")})
                    labels = c.get("Labels") or {}
                    workdir = labels.get("com.docker.compose.project.working_dir")
                    route = None
                    for pt in ports:
                        if pt in nginx_routes:
                            route = nginx_routes[pt]
                            break
                    # Special case: host-network mihomo
                    if name == "mihomo" and not ports:
                        ports = [7890, 7891, 7892, 7893]
                        route = nginx_routes.get(9091)
                    services.append(
                        {
                            "id": name,
                            "name": name,
                            "source": "docker",
                            "source_label": "Docker",
                            "group": "app",
                            "status": "running" if state == "running" else "stopped",
                            "state_text": "异常" if health == "unhealthy" else ("运行中" if state == "running" else "已停止"),
                            "health": health,
                            "ports": ports,
                            "port_label": format_ports(ports),
                            "route": route,
                            "memory_bytes": mem_bytes,
                            "uptime_text": status_text,
                            "restarts": 0,
                            "cwd": workdir,
                            "image": c.get("Image"),
                            "control_target": name,
                        }
                    )
            meta["ok"] = True
            meta["count"] = len(services)
        except Exception as exc:
            meta["error"] = repr(exc)
        return services, meta

    def _scan_pm2(self, port_map: dict[int, set[int]], nginx_routes: dict[int, str]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        services: list[dict[str, Any]] = []
        meta = {"key": "pm2", "label": "PM2", "ok": False, "count": 0, "error": None}
        cmd: list[str]
        if PM2_NODE.exists() and PM2_SCRIPT.exists():
            cmd = [str(PM2_NODE), str(PM2_SCRIPT), "jlist"]
        elif shutil.which("pm2"):
            cmd = [shutil.which("pm2") or "pm2", "jlist"]
        else:
            meta["error"] = "未找到 pm2"
            return services, meta

        try:
            pm2_env = os.environ.copy()
            if PM2_NODE.parent.exists():
                pm2_env["PATH"] = f"{PM2_NODE.parent}:{pm2_env.get('PATH', '')}"
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15.0, env=pm2_env)
            raw = (proc.stdout or "").strip()
            # PM2 sometimes prints banner lines before JSON array
            idx = raw.find("[")
            if idx == -1:
                meta["error"] = (proc.stderr or raw or "PM2 输出非 JSON")[:120]
                return services, meta
            apps = json.loads(raw[idx:])
            now_ms = int(time.time() * 1000)
            for app in apps:
                name = app.get("name") or f"pm2-{app.get('pm_id')}"
                env = app.get("pm2_env") or {}
                status_raw = env.get("status") or "stopped"
                pid = app.get("pid") or 0
                ports = _pid_tree_ports(pid, port_map) if status_raw == "online" else []
                mem_bytes = _pid_tree_rss(pid) if status_raw == "online" else 0
                if mem_bytes == 0:
                    mem_bytes = int((app.get("monit") or {}).get("memory") or 0)
                pm_uptime = int(env.get("pm_uptime") or 0)
                uptime_sec = max(0, (now_ms - pm_uptime) // 1000) if (status_raw == "online" and pm_uptime) else 0
                restarts = int(env.get("restart_time") or 0)
                route = None
                for pt in ports:
                    if pt in nginx_routes:
                        route = nginx_routes[pt]
                        break
                services.append(
                    {
                        "id": name,
                        "name": name,
                        "source": "pm2",
                        "source_label": "PM2",
                        "group": "app",
                        "status": "running" if status_raw == "online" else ("errored" if status_raw == "errored" else "stopped"),
                        "state_text": "运行中" if status_raw == "online" else ("异常" if status_raw == "errored" else "已停止"),
                        "ports": ports,
                        "port_label": format_ports(ports),
                        "route": route,
                        "memory_bytes": mem_bytes,
                        "uptime_sec": uptime_sec,
                        "restarts": restarts,
                        "cwd": env.get("pm_cwd"),
                        "pm_id": app.get("pm_id"),
                        "control_target": name,
                        "out_log": env.get("pm_out_log_path"),
                        "err_log": env.get("pm_err_log_path"),
                    }
                )
            meta["ok"] = True
            meta["count"] = len(services)
        except Exception as exc:
            meta["error"] = repr(exc)
        return services, meta

    def _systemctl_show_batch(self, units: list[str], user: bool = False, is_timer: bool = False) -> dict[str, dict[str, str]]:
        if not units:
            return {}
        base = ["systemctl"]
        if user:
            base.append("--user")
        props = (
            "Id,Description,LoadState,ActiveState,Result,LastTriggerUSec,NextElapseUSecRealtime"
            if is_timer
            else "Id,Description,LoadState,ActiveState,SubState,MainPID,MemoryCurrent,ActiveEnterTimestamp,NRestarts,WorkingDirectory"
        )
        cmd = [
            *base,
            "show",
            "--no-pager",
            f"--property={props}",
            *units,
        ]
        env = user_systemd_env() if user else os.environ.copy()
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=10.0, env=env)
            blocks = proc.stdout.strip().split("\n\n")
            out: dict[str, dict[str, str]] = {}
            for block in blocks:
                kv: dict[str, str] = {}
                for line in block.splitlines():
                    if "=" in line:
                        k, v = line.split("=", 1)
                        kv[k] = v
                uid = kv.get("Id")
                if uid:
                    out[uid] = kv
            return out
        except Exception:
            return {}

    def _scan_systemd_system(self, port_map: dict[int, set[int]], nginx_routes: dict[int, str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
        services: list[dict[str, Any]] = []
        jobs: list[dict[str, Any]] = []
        meta = {"key": "systemd", "label": "Systemd", "ok": False, "count": 0, "error": None}
        try:
            unit_names: set[str] = set(SYSTEMD_INFRA_ALLOWLIST)
            timer_names: set[str] = set()
            sys_dir = Path("/etc/systemd/system")
            if sys_dir.exists():
                for p in sys_dir.iterdir():
                    if p.is_dir():
                        continue
                    if p.name.endswith(".service") and not p.is_symlink():
                        if not p.name.startswith("snap.") and not p.name.endswith(".pre-node-24.22.3"):
                            if p.name != "nvidia-cdi-refresh.service":
                                unit_names.add(p.name)
                    elif p.name.endswith(".timer") and not p.is_symlink():
                        timer_names.add(p.name)

            # Exclude oneshot services paired with a timer
            paired_services = {t.replace(".timer", ".service") for t in timer_names}
            unit_names -= paired_services

            shown = self._systemctl_show_batch(sorted(unit_names), user=False)
            for unit, kv in shown.items():
                if kv.get("LoadState") != "loaded":
                    continue
                short_id = unit.replace(".service", "")
                active = kv.get("ActiveState") or "inactive"
                sub = kv.get("SubState") or ""
                pid = int(kv.get("MainPID") or 0)
                mem_raw = kv.get("MemoryCurrent") or ""
                mem_bytes = int(mem_raw) if mem_raw.isdigit() else (_pid_tree_rss(pid) if pid else 0)
                if pid and _pid_tree_rss(pid) > mem_bytes:
                    mem_bytes = _pid_tree_rss(pid)
                ports = _pid_tree_ports(pid, port_map) if pid else []
                # Known infra default ports when socket-activated or non-child PID
                if short_id == "nginx" and not ports:
                    ports = [443]
                elif short_id == "smbd" and not ports:
                    ports = [445]
                elif short_id == "ssh" and not ports:
                    ports = [22]
                elif short_id == "snap.cups.cupsd" and not ports:
                    ports = [631]
                route = None
                for pt in ports:
                    if pt in nginx_routes and short_id not in ("nginx", "tailscaled"):
                        route = nginx_routes[pt]
                        break
                is_infra = unit in SYSTEMD_INFRA_ALLOWLIST
                restarts = int(kv.get("NRestarts") or 0) if (kv.get("NRestarts") or "").isdigit() else 0
                running = active == "active" or (short_id == "ssh" and 22 in {p for ps in port_map.values() for p in ps})
                services.append(
                    {
                        "id": short_id,
                        "name": short_id,
                        "source": "systemd",
                        "source_label": "systemd",
                        "group": "infra" if is_infra else "app",
                        "status": "running" if running else "stopped",
                        "state_text": "运行中" if active == "active" else ("按需待命" if (short_id == "ssh" and running) else "已停止"),
                        "ports": ports,
                        "port_label": format_ports(ports),
                        "route": route,
                        "memory_bytes": mem_bytes if mem_bytes < (1 << 50) else 0,
                        "restarts": restarts,
                        "cwd": kv.get("WorkingDirectory") or None,
                        "description": kv.get("Description"),
                        "control_target": unit,
                        "sub_state": sub,
                    }
                )

            shown_timers = self._systemctl_show_batch(sorted(timer_names), user=False, is_timer=True)
            for tunit, kv in shown_timers.items():
                if kv.get("LoadState") != "loaded":
                    continue
                svc_unit = tunit.replace(".timer", ".service")
                sched = self._read_timer_schedule(sys_dir / tunit)
                active_ok = kv.get("ActiveState") == "active"
                res_val = (kv.get("Result") or "").lower()
                st_key = "error" if res_val not in ("", "success", "n/a") else ("active" if active_ok else "stopped")
                jobs.append(
                    {
                        "id": tunit.replace(".timer", ""),
                        "name": tunit.replace(".timer", ""),
                        "type": "system_timer",
                        "type_label": "System Timer",
                        "schedule": sched,
                        "description": kv.get("Description") or "",
                        "last_trigger": kv.get("LastTriggerUSec") or "",
                        "next_trigger": kv.get("NextElapseUSecRealtime") or "",
                        "status": st_key,
                        "cwd": self._read_service_cwd(sys_dir / svc_unit),
                        "control_target": svc_unit,
                        "rules": [],
                    }
                )
            meta["ok"] = True
            meta["count"] = len([s for s in services if s["group"] == "app"])
        except Exception as exc:
            meta["error"] = str(exc)
        return services, jobs, meta

    def _scan_systemd_user(self, port_map: dict[int, set[int]], nginx_routes: dict[int, str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
        services: list[dict[str, Any]] = []
        jobs: list[dict[str, Any]] = []
        meta = {"key": "systemd_user", "label": "User Systemd", "ok": False, "count": 0, "error": None}
        user_dir = HOME_DIR / ".config" / "systemd" / "user"
        if not user_dir.exists():
            meta["ok"] = True
            return services, jobs, meta
        try:
            service_units: set[str] = set()
            timer_units: set[str] = set()
            for p in user_dir.iterdir():
                if p.is_dir():
                    continue
                if p.name.endswith(".service"):
                    service_units.add(p.name)
                elif p.name.endswith(".timer"):
                    timer_units.add(p.name)

            paired = {t.replace(".timer", ".service") for t in timer_units}
            service_units -= paired

            shown = self._systemctl_show_batch(sorted(service_units), user=True)
            for unit, kv in shown.items():
                if kv.get("LoadState") != "loaded":
                    continue
                short_id = unit.replace(".service", "")
                active = kv.get("ActiveState") or "inactive"
                pid = int(kv.get("MainPID") or 0)
                mem_raw = kv.get("MemoryCurrent") or ""
                mem_bytes = int(mem_raw) if mem_raw.isdigit() else 0
                rss = _pid_tree_rss(pid) if pid else 0
                if rss > mem_bytes or mem_bytes > (1 << 50):
                    mem_bytes = rss
                ports = _pid_tree_ports(pid, port_map) if pid else []
                route = None
                for pt in ports:
                    if pt in nginx_routes:
                        route = nginx_routes[pt]
                        break
                services.append(
                    {
                        "id": short_id,
                        "name": short_id,
                        "source": "systemd_user",
                        "source_label": "user",
                        "group": "infra" if "postgres" in short_id else "app",
                        "status": "running" if active == "active" else "stopped",
                        "state_text": "运行中" if active == "active" else "已停止",
                        "ports": ports,
                        "port_label": format_ports(ports),
                        "route": route,
                        "memory_bytes": mem_bytes,
                        "restarts": int(kv.get("NRestarts") or 0) if (kv.get("NRestarts") or "").isdigit() else 0,
                        "cwd": kv.get("WorkingDirectory") or None,
                        "description": kv.get("Description"),
                        "control_target": unit,
                    }
                )

            shown_timers = self._systemctl_show_batch(sorted(timer_units), user=True, is_timer=True)
            for tunit, kv in shown_timers.items():
                if kv.get("LoadState") != "loaded":
                    continue
                svc_unit = tunit.replace(".timer", ".service")
                sched = self._read_timer_schedule(user_dir / tunit)
                active_ok = kv.get("ActiveState") == "active"
                res_val = (kv.get("Result") or "").lower()
                st_key = "error" if res_val not in ("", "success", "n/a") else ("active" if active_ok else "stopped")
                jobs.append(
                    {
                        "id": tunit.replace(".timer", ""),
                        "name": tunit.replace(".timer", ""),
                        "type": "user_timer",
                        "type_label": "User Timer",
                        "schedule": sched,
                        "description": kv.get("Description") or "",
                        "last_trigger": kv.get("LastTriggerUSec") or "",
                        "next_trigger": kv.get("NextElapseUSecRealtime") or "",
                        "status": st_key,
                        "cwd": self._read_service_cwd(user_dir / svc_unit),
                        "control_target": svc_unit,
                        "rules": [],
                    }
                )
            meta["ok"] = True
            meta["count"] = len(services)
        except Exception as exc:
            meta["error"] = str(exc)
        return services, jobs, meta

    @staticmethod
    def _read_service_cwd(svc_path: Path) -> str | None:
        if not svc_path.exists():
            return None
        wd: str | None = None
        exec_cmd: str | None = None
        try:
            for line in svc_path.read_text(encoding="utf-8", errors="ignore").splitlines():
                s = line.strip()
                if s.startswith("WorkingDirectory="):
                    wd = s.split("=", 1)[1].strip().lstrip("!-")
                elif s.startswith("ExecStart=") and not exec_cmd:
                    exec_cmd = s.split("=", 1)[1].strip()
        except Exception:
            return None
        if wd:
            return wd
        if exec_cmd:
            # Extract script or binary directory as fallback
            parts = exec_cmd.split()
            for tok in reversed(parts):
                if tok.startswith("/") and not tok.startswith("/usr/bin/env"):
                    return tok
        return None

    @staticmethod
    def _read_timer_schedule(timer_path: Path) -> str:
        try:
            for line in timer_path.read_text(encoding="utf-8", errors="ignore").splitlines():
                if line.strip().startswith("OnCalendar="):
                    return line.split("=", 1)[1].strip()
        except Exception:
            pass
        return "定时触发"

    def _scan_crontab(self) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        jobs: list[dict[str, Any]] = []
        meta = {"key": "cron", "label": "Crontab", "ok": False, "count": 0, "error": None}
        if not shutil.which("crontab"):
            meta["error"] = "未安装 crontab"
            return jobs, meta
        try:
            proc = subprocess.run(["crontab", "-l"], capture_output=True, text=True, timeout=3.0)
            if proc.returncode != 0 and "no crontab" in (proc.stderr or "").lower():
                meta["ok"] = True
                return jobs, meta
            lines = (proc.stdout or "").splitlines()
            groups: dict[str, list[dict[str, str]]] = {}
            group_disabled: dict[str, list[bool]] = {}
            group_cwds: dict[str, str] = {}
            cur_group = "custom"
            for raw in lines:
                s = raw.strip()
                if s.startswith("# BEGIN "):
                    cur_group = s[len("# BEGIN ") :].replace("managed jobs", "").strip() or "managed"
                    groups.setdefault(cur_group, [])
                    group_disabled.setdefault(cur_group, [])
                    continue
                if s.startswith("# END "):
                    cur_group = "custom"
                    continue
                is_disabled = False
                if s.startswith("# HD_DISABLED "):
                    is_disabled = True
                    s = s[len("# HD_DISABLED ") :].strip()
                if not s or s.startswith("#") or re.match(r"^[A-Z_]+=", s):
                    continue
                parts = s.split(None, 5)
                if len(parts) == 6:
                    sched = " ".join(parts[:5])
                    cmd_str = parts[5]
                    m_cd = re.search(r"cd\s+([^\s;&]+)", cmd_str)
                    if m_cd and cur_group not in group_cwds:
                        group_cwds[cur_group] = m_cd.group(1)
                    # Prefer the actual target module (last -m ...) rather than the trading_day guard
                    mods = re.findall(r"-m\s+([\w.]+(?:\s+--[a-zA-Z0-9_-]+)?)", cmd_str)
                    label = mods[-1] if mods else cmd_str
                    rule_tag = ""
                    m_rule = re.search(r"--rule\s+([a-zA-Z0-9_-]+)", cmd_str)
                    if m_rule:
                        rule_tag = m_rule.group(1)
                    groups.setdefault(cur_group, []).append(
                        {"schedule": sched, "command": label, "rule_tag": rule_tag}
                    )
                    group_disabled.setdefault(cur_group, []).append(is_disabled)

            for gname, rules in groups.items():
                if not rules:
                    continue
                flags = group_disabled.get(gname) or []
                all_disabled = bool(flags) and all(flags)
                sched_summary = " / ".join(sorted({f"{r['schedule'].split()[1].zfill(2)}:{r['schedule'].split()[0].zfill(2)}" for r in rules if r['schedule'].split()[0].isdigit() and r['schedule'].split()[1].isdigit()}))
                if not sched_summary:
                    sched_summary = rules[0]["schedule"]
                else:
                    sched_summary = f"工作日 {sched_summary}" if "1-5" in rules[0]["schedule"] else sched_summary
                jobs.append(
                    {
                        "id": f"cron-{gname}",
                        "name": f"{gname} ({len(rules)})",
                        "type": "crontab",
                        "type_label": "Crontab",
                        "schedule": sched_summary,
                        "description": f"由 crontab 调度的 {len(rules)} 条任务规则",
                        "last_trigger": "",
                        "next_trigger": "",
                        "status": "stopped" if all_disabled else "active",
                        "cwd": group_cwds.get(gname),
                        "control_target": None,
                        "log_hint": str(REPOS_DIR / gname / "logs" / f"{gname}-sync.log"),
                        "rules": rules,
                    }
                )
            meta["ok"] = True
            meta["count"] = len(jobs)
        except Exception as exc:
            meta["error"] = str(exc)
        return jobs, meta

    def _scan_unstarted_repos(self, existing: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        services: list[dict[str, Any]] = []
        meta = {"key": "repos", "label": "~/repos 未启动", "ok": False, "count": 0, "error": None}
        if not REPOS_DIR.exists():
            meta["ok"] = True
            return services, meta
        known_ids = {s["id"].lower() for s in existing}
        known_cwds = {str(Path(s["cwd"]).resolve()) for s in existing if s.get("cwd")}
        try:
            for d in sorted(REPOS_DIR.iterdir()):
                if not d.is_dir() or d.name.startswith("."):
                    continue
                if d.name.lower() in known_ids or str(d.resolve()) in known_cwds:
                    continue
                eco = next((d / f for f in ("ecosystem.config.js", "ecosystem.config.cjs") if (d / f).exists()), None)
                comp = next((d / f for f in ("docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml") if (d / f).exists()), None)
                if not eco and not comp:
                    continue
                # Skip if already running as systemd unit matching repo name
                if any(d.name.lower() in kid for kid in known_ids):
                    continue
                if eco:
                    services.append(
                        {
                            "id": d.name,
                            "name": d.name,
                            "source": "unstarted_pm2",
                            "source_label": "未部署",
                            "group": "app",
                            "status": "stopped",
                            "state_text": "未启动",
                            "ports": [],
                            "port_label": "PM2 配置就绪",
                            "route": None,
                            "memory_bytes": 0,
                            "restarts": 0,
                            "cwd": str(d),
                            "control_target": str(eco),
                            "config_file": str(eco),
                        }
                    )
                elif comp:
                    services.append(
                        {
                            "id": d.name,
                            "name": d.name,
                            "source": "unstarted_compose",
                            "source_label": "未部署",
                            "group": "app",
                            "status": "stopped",
                            "state_text": "未启动",
                            "ports": [],
                            "port_label": "Compose 配置就绪",
                            "route": None,
                            "memory_bytes": 0,
                            "restarts": 0,
                            "cwd": str(d),
                            "control_target": str(comp),
                            "config_file": str(comp),
                        }
                    )
            meta["ok"] = True
            meta["count"] = len(services)
        except Exception as exc:
            meta["error"] = repr(exc)
        return services, meta

    async def scan(self, force: bool = False) -> dict[str, Any]:
        now = time.monotonic()
        if not force and self._last_result and (now - self._last_scan_mono) < 10.0:
            return self._last_result

        async with self._lock:
            now = time.monotonic()
            if not force and self._last_result and (now - self._last_scan_mono) < 10.0:
                return self._last_result

            t0 = time.monotonic()
            overrides = load_overrides()
            svc_ov: dict[str, Any] = overrides.get("services") or {}
            public_base = (overrides.get("public_base_url") or "").rstrip("/")

            port_map = _build_pid_port_map()
            nginx_routes = self._get_nginx_routes()

            (docker_svcs, m_docker), (pm2_svcs, m_pm2), (sys_svcs, sys_jobs, m_sys), (usr_svcs, usr_jobs, m_usr), (cron_jobs, m_cron) = await asyncio.gather(
                self._scan_docker(nginx_routes),
                asyncio.to_thread(self._scan_pm2, port_map, nginx_routes),
                asyncio.to_thread(self._scan_systemd_system, port_map, nginx_routes),
                asyncio.to_thread(self._scan_systemd_user, port_map, nginx_routes),
                asyncio.to_thread(self._scan_crontab),
            )

            raw_services = [*pm2_svcs, *docker_svcs, *sys_svcs, *usr_svcs]
            unstarted_svcs, m_repos = self._scan_unstarted_repos(raw_services)
            raw_services.extend(unstarted_svcs)

            all_services: list[dict[str, Any]] = []
            cache_dirty = False
            for svc in raw_services:
                ov = svc_ov.get(svc["id"]) or {}
                if ov.get("hidden"):
                    continue
                svc["label"] = ov.get("label") or svc["name"]
                if ov.get("group") in ("app", "infra"):
                    svc["group"] = ov["group"]
                if ov.get("cwd"):
                    svc["cwd"] = ov["cwd"]
                svc["protected"] = bool(ov.get("protected", svc["id"] in DEFAULT_PROTECTED_IDS or svc["group"] == "infra"))
                svc["allow_stop"] = bool(ov.get("allow_stop", svc["id"] != "home-deck"))
                svc["warning"] = ov.get("warning") or (
                    f"停止 {svc['label']} 可能会影响依赖它的服务或远程连接。" if svc["protected"] else None
                )
                warn_th = int(ov.get("restart_warn_threshold", 5))
                svc["restart_warn_threshold"] = warn_th
                svc["restart_warn"] = int(svc.get("restarts") or 0) >= warn_th
                svc["custom_url"] = ov.get("url") or None
                raw_tags = ov.get("tags")
                svc["tags"] = [str(t).strip() for t in raw_tags if str(t).strip()] if isinstance(raw_tags, list) else []
                sid = svc["id"]
                if svc.get("route"):
                    if self._last_known_route.get(sid) != svc["route"]:
                        self._last_known_route[sid] = svc["route"]
                        cache_dirty = True
                else:
                    fallback_route = self._last_known_route.get(sid)
                    if not fallback_route and ov.get("url") and public_base and str(ov["url"]).startswith(public_base):
                        url_path = str(ov["url"])[len(public_base) :].split("?", 1)[0].split("#", 1)[0]
                        if url_path.startswith("/"):
                            # Match longest Nginx location prefix (excluding "/")
                            matched_loc = ""
                            for rule in self._nginx_proxy_rules:
                                loc = rule["location"]
                                if loc != "/" and url_path.startswith(loc) and len(loc) > len(matched_loc):
                                    matched_loc = loc
                            fallback_route = matched_loc or url_path
                    if not fallback_route:
                        # Fallback: match Nginx snippet filename (e.g. deepseek-harness.conf)
                        hit = self._nginx_by_name.get(sid.lower())
                        if hit:
                            fallback_route = hit[0]
                            if not svc.get("ports"):
                                svc["ports"] = [hit[1]]
                                svc["port_label"] = format_ports([hit[1]])
                    if fallback_route:
                        svc["route"] = fallback_route
                if svc.get("ports"):
                    if self._last_known_ports.get(sid) != svc["ports"]:
                        self._last_known_ports[sid] = svc["ports"]
                        cache_dirty = True
                elif svc.get("route"):
                    fb_ports = self._last_known_ports.get(sid)
                    if not fb_ports:
                        fb_ports = sorted(p for p, r in nginx_routes.items() if r == svc["route"])
                    if fb_ports:
                        svc["ports"] = fb_ports
                        svc["port_label"] = format_ports(fb_ports)
                if ov.get("url"):
                    svc["url"] = ov["url"]
                elif svc.get("route") and public_base:
                    svc["url"] = public_base + svc["route"]
                else:
                    svc["url"] = None
                if svc["id"] == "nginx" and self._nginx_proxy_rules:
                    svc["proxy_rules"] = self._nginx_proxy_rules
                all_services.append(svc)
            if cache_dirty:
                self._save_service_cache()

            # Sort apps with running first, unstarted near end, stable label order
            order_map = {"running": 0, "errored": 1, "stopped": 2}
            all_services.sort(key=lambda s: (0 if s["group"] == "app" else 1, order_map.get(s["status"], 9), s["label"].lower()))

            raw_jobs = [*usr_jobs, *sys_jobs, *cron_jobs]
            job_ov: dict[str, Any] = overrides.get("jobs") or {}
            jobs: list[dict[str, Any]] = []
            for j in raw_jobs:
                ov = job_ov.get(j["id"]) or {}
                if ov.get("hidden"):
                    continue
                if ov.get("label"):
                    j["name"] = ov["label"]
                if ov.get("description"):
                    j["description"] = ov["description"]
                jobs.append(j)
            m_nginx = {"key": "nginx", "label": "Nginx 路由", "ok": bool(nginx_routes), "count": len(nginx_routes), "error": None}

            elapsed_ms = int((time.monotonic() - t0) * 1000)
            result = {
                "scanned_at": int(time.time()),
                "duration_ms": elapsed_ms,
                "services": all_services,
                "jobs": jobs,
                "sources": [m_docker, m_pm2, m_sys, m_usr, {"key": "timers_cron", "label": "Timers & Cron", "ok": m_cron["ok"], "count": len(jobs), "error": m_cron["error"]}, m_nginx, m_repos],
            }
            self._last_result = result
            self._last_scan_mono = time.monotonic()
            return result
