from __future__ import annotations

import asyncio
import json
import os
import re
import socket
import subprocess
import time
from collections import deque
from typing import Any, AsyncIterator

from .config import DEFAULT_PROTECTED_IDS, load_overrides
from .discovery import format_ports

UNIT_RE = re.compile(r"^[a-zA-Z0-9_.@-]+\.(service|timer)$")

REMOTE_TELEMETRY_PY = r"""
import json, os, time, subprocess

def read_stat():
    with open('/proc/stat') as f:
        p = f.readline().split()
    vals = list(map(int, p[1:]))
    idle = vals[3] + (vals[4] if len(vals) > 4 else 0)
    total = sum(vals)
    return idle, total

def read_mem():
    m = {}
    with open('/proc/meminfo') as f:
        for line in f:
            k, v = line.split(':', 1)
            m[k] = int(v.strip().split()[0]) * 1024
    total = m.get('MemTotal', 0)
    avail = m.get('MemAvailable', 0)
    used = max(0, total - avail)
    sw_total = m.get('SwapTotal', 0)
    sw_free = m.get('SwapFree', 0)
    return {
        'used_bytes': used,
        'total_bytes': total,
        'available_bytes': avail,
        'percent': round(used * 100.0 / total, 1) if total else 0.0,
        'swap_used_bytes': max(0, sw_total - sw_free),
        'swap_total_bytes': sw_total,
    }

def read_disk():
    st = os.statvfs('/')
    total = st.f_blocks * st.f_frsize
    free = st.f_bavail * st.f_frsize
    used = max(0, total - st.f_bfree * st.f_frsize)
    return {
        'used_bytes': used,
        'total_bytes': total,
        'free_bytes': free,
        'percent': round(used * 100.0 / total, 1) if total else 0.0,
        'type': '云盘',
    }

def read_net():
    nets = {}
    with open('/proc/net/dev') as f:
        for line in f.readlines()[2:]:
            if ':' not in line:
                continue
            name, rest = line.split(':', 1)
            name = name.strip()
            cols = rest.split()
            nets[name] = (int(cols[0]), int(cols[8]))
    return nets

def read_cpu_info():
    model = 'CPU'
    threads = 0
    with open('/proc/cpuinfo') as f:
        for line in f:
            if line.startswith('processor'):
                threads += 1
            elif line.startswith('model name') and model == 'CPU':
                model = line.split(':', 1)[1].strip()
    return model, threads

def read_uptime():
    with open('/proc/uptime') as f:
        return int(float(f.read().split()[0]))

idle, total = read_stat()
model, threads = read_cpu_info()
print(json.dumps({
    'ts': time.time(),
    'uptime_sec': read_uptime(),
    'cpu_idle': idle,
    'cpu_total': total,
    'cpu_model': model,
    'cpu_threads': threads,
    'memory': read_mem(),
    'disk': read_disk(),
    'net': read_net(),
}))
"""

REMOTE_DISCOVERY_PY = r"""
import json, os, re, subprocess, time
from pathlib import Path

PM2_BIN = os.environ.get('HD_PM2_BIN') or str(Path.home() / '.local/lib/node_modules/pm2/bin/pm2')
ENV_PATH = f"{Path.home() / '.local/bin'}:/usr/local/bin:/usr/bin:/bin"

def run(cmd, timeout=8):
    env = os.environ.copy()
    env['PATH'] = ENV_PATH + ':' + env.get('PATH', '')
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=env)

def get_listen_ports():
    res = {}
    try:
        p = run(['sudo', '-n', 'ss', '-tlnp'], timeout=5)
        for line in p.stdout.splitlines():
            m_port = re.search(r':(\d+)\s', line)
            m_pids = re.findall(r'pid=(\d+)', line)
            if m_port:
                pt = int(m_port.group(1))
                for pid in m_pids:
                    res.setdefault(int(pid), set()).add(pt)
    except Exception:
        pass
    return res

def get_rss(pid):
    try:
        with open(f'/proc/{pid}/statm') as f:
            return int(f.read().split()[1]) * os.sysconf('SC_PAGE_SIZE')
    except Exception:
        return 0

def scan_pm2(port_map):
    items = []
    meta = {'key': 'pm2', 'label': 'PM2', 'ok': False, 'count': 0, 'error': None}
    if not Path(PM2_BIN).exists():
        meta['ok'] = True
        return items, meta
    try:
        p = run([PM2_BIN, 'jlist'], timeout=12)
        idx = p.stdout.find('[')
        if idx == -1:
            meta['error'] = (p.stderr or p.stdout or 'PM2 非 JSON')[:120]
            return items, meta
        apps = json.loads(p.stdout[idx:])
        now_ms = int(time.time() * 1000)
        for app in apps:
            name = app.get('name') or f"pm2-{app.get('pm_id')}"
            env = app.get('pm2_env') or {}
            st = env.get('status') or 'stopped'
            pid = app.get('pid') or 0
            ports = sorted(port_map.get(pid, set())) if st == 'online' else []
            mem = int((app.get('monit') or {}).get('memory') or 0)
            if not mem and pid:
                mem = get_rss(pid)
            pm_up = int(env.get('pm_uptime') or 0)
            up_sec = max(0, (now_ms - pm_up) // 1000) if (st == 'online' and pm_up) else 0
            items.append({
                'id': name,
                'name': name,
                'source': 'pm2',
                'source_label': 'PM2',
                'group': 'app',
                'status': 'running' if st == 'online' else ('errored' if st == 'errored' else 'stopped'),
                'state_text': '运行中' if st == 'online' else ('异常' if st == 'errored' else '已停止'),
                'ports': ports,
                'memory_bytes': mem,
                'uptime_sec': up_sec,
                'restarts': int(env.get('restart_time') or 0),
                'cwd': env.get('pm_cwd'),
                'pm_id': app.get('pm_id'),
                'control_target': name,
                'out_log': env.get('pm_out_log_path'),
                'err_log': env.get('pm_err_log_path'),
            })
        meta['ok'] = True
        meta['count'] = len(items)
    except Exception as e:
        meta['error'] = repr(e)
    return items, meta

def scan_systemd(port_map):
    items = []
    meta = {'key': 'systemd', 'label': 'Systemd', 'ok': False, 'count': 0, 'error': None}
    units = ['derper.service', 'nginx.service', 'tailscaled.service', 'ssh.service', 'cron.service', 'chrony.service', 'tat_agent.service']
    infra_set = {'nginx.service', 'tailscaled.service', 'ssh.service', 'cron.service', 'chrony.service', 'tat_agent.service'}
    default_ports = {'derper': [8443], 'nginx': [80, 443], 'ssh': [22]}
    try:
        p = run(['systemctl', 'show', '--no-pager', '--property=Id,Description,LoadState,ActiveState,SubState,MainPID,MemoryCurrent,NRestarts,WorkingDirectory', *units], timeout=8)
        for blk in p.stdout.strip().split('\n\n'):
            kv = {}
            for ln in blk.splitlines():
                if '=' in ln:
                    k, v = ln.split('=', 1)
                    kv[k] = v
            uid = kv.get('Id')
            if not uid or kv.get('LoadState') != 'loaded':
                continue
            sid = uid.replace('.service', '')
            active = kv.get('ActiveState') or 'inactive'
            pid = int(kv.get('MainPID') or 0)
            mem_raw = kv.get('MemoryCurrent') or ''
            mem = int(mem_raw) if mem_raw.isdigit() and int(mem_raw) < (1 << 50) else (get_rss(pid) if pid else 0)
            ports = sorted(port_map.get(pid, set())) if pid else []
            if not ports and sid in default_ports:
                ports = default_ports[sid]
            items.append({
                'id': sid,
                'name': sid,
                'source': 'systemd',
                'source_label': 'systemd',
                'group': 'infra' if uid in infra_set else 'app',
                'status': 'running' if active == 'active' else 'stopped',
                'state_text': '运行中' if active == 'active' else '已停止',
                'ports': ports,
                'memory_bytes': mem,
                'restarts': int(kv.get('NRestarts') or 0) if (kv.get('NRestarts') or '').isdigit() else 0,
                'cwd': kv.get('WorkingDirectory') or None,
                'description': kv.get('Description'),
                'control_target': uid,
            })
        meta['ok'] = True
        meta['count'] = len(items)
    except Exception as e:
        meta['error'] = repr(e)
    return items, meta

def scan_nginx_routes():
    routes = []
    try:
        for p in Path('/etc/nginx/sites-enabled').iterdir():
            txt = p.read_text(encoding='utf-8', errors='ignore')
            for m in re.finditer(r'location\s+(?:=\s*|\^~\s*)?(/[^\s{]*)\s*\{[^}]*proxy_pass\s+([^;\s]+)', txt, re.S):
                routes.append({'location': m.group(1), 'target': m.group(2)})
    except Exception:
        pass
    return routes

port_map = get_listen_ports()
pm2_items, m_pm2 = scan_pm2(port_map)
sys_items, m_sys = scan_systemd(port_map)
routes = scan_nginx_routes()
m_nginx = {'key': 'nginx', 'label': 'Nginx 反代规则', 'ok': bool(routes), 'count': len(routes), 'error': None}
print(json.dumps({'services': pm2_items + sys_items, 'sources': [m_pm2, m_sys, m_nginx], 'nginx_routes': routes}))
"""


def _ssh_base_args(target: str) -> list[str]:
    return [
        "ssh",
        "-o", "BatchMode=yes",
        "-o", "ConnectTimeout=5",
        "-o", "ControlMaster=auto",
        "-o", "ControlPersist=180",
        "-o", "ControlPath=/tmp/hd-ssh-%r@%h:%p",
        target,
    ]


class RemoteHostManager:
    def __init__(self, host_cfg: dict[str, Any]) -> None:
        self.cfg = host_cfg
        self.host_id = host_cfg["id"]
        self.ssh_target = host_cfg["ssh_target"]
        self._last_cpu: tuple[int, int] | None = None
        self._last_net_ts = 0.0
        self._last_net: dict[str, list[int]] = {}
        self._last_disc: dict[str, Any] | None = None
        self._last_disc_mono = 0.0
        self._health_cache_ts = 0.0
        self._health_cache: dict[str, tuple[bool, int | None]] = {
            "physical": (True, None),
            "tailscale": (True, None),
        }
        self._disc_lock = asyncio.Lock()
        self.history: dict[str, deque[float]] = {
            "cpu": deque(maxlen=24),
            "net_rx": deque(maxlen=24),
            "net_tx": deque(maxlen=24),
            "ts_rx": deque(maxlen=24),
            "ts_tx": deque(maxlen=24),
        }

    def _run_remote_py(self, script: str, timeout: float = 12.0, extra_env: dict[str, str] | None = None) -> str:
        prefix = ""
        if extra_env:
            prefix = " ".join(f"{k}={v}" for k, v in extra_env.items()) + " "
        cmd = [*_ssh_base_args(self.ssh_target), f"{prefix}python3 -"]
        proc = subprocess.run(cmd, input=script, capture_output=True, text=True, timeout=timeout)
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or f"SSH exited {proc.returncode}").strip()[:240])
        return proc.stdout

    async def telemetry_snapshot(self) -> dict[str, Any]:
        raw = await asyncio.to_thread(self._run_remote_py, REMOTE_TELEMETRY_PY, 8.0)
        data = json.loads(raw)

        idle = int(data["cpu_idle"])
        total = int(data["cpu_total"])
        cpu_pct = 0.0
        if self._last_cpu is not None:
            dt_total = max(1, total - self._last_cpu[1])
            dt_idle = max(0, idle - self._last_cpu[0])
            cpu_pct = round(max(0.0, min(100.0, (dt_total - dt_idle) * 100.0 / dt_total)), 1)
        self._last_cpu = (idle, total)

        now_ts = float(data["ts"])
        dt = max(0.5, now_ts - self._last_net_ts) if self._last_net_ts else 1.0
        nets = data.get("net") or {}

        phys_iface = "eth0" if "eth0" in nets else next((k for k in nets if k.startswith(("en", "eth"))), "eth0")

        def rates(name: str) -> tuple[float, float, bool]:
            cur = nets.get(name)
            prev = self._last_net.get(name)
            if not cur:
                return 0.0, 0.0, False
            if not prev or not self._last_net_ts:
                return 0.0, 0.0, True
            rx = max(0, int(cur[0]) - int(prev[0])) / dt
            tx = max(0, int(cur[1]) - int(prev[1])) / dt
            return round(rx, 1), round(tx, 1), True

        phys_rx, phys_tx, phys_up = rates(phys_iface)
        ts_rx, ts_tx, ts_up = rates("tailscale0")
        self._last_net = nets
        self._last_net_ts = now_ts

        now_mono = time.monotonic()
        if self._health_cache_ts == 0.0 or (now_mono - self._health_cache_ts) >= 30.0:
            def _probe(host: str, port: int) -> tuple[bool, int | None]:
                t0 = time.monotonic()
                try:
                    with socket.create_connection((host, port), timeout=2.0):
                        return True, int((time.monotonic() - t0) * 1000)
                except Exception:
                    return False, None

            ts_ip = self.cfg.get("tailscale_ip")
            pub_ip = self.cfg.get("public_ip")

            def _probe_or_skip(host: str | None, port: int, is_up: bool) -> tuple[bool, int | None]:
                if not is_up:
                    return False, None
                if not host:
                    return True, None
                return _probe(host, port)

            ts_peer_res, phys_res = await asyncio.gather(
                asyncio.to_thread(_probe_or_skip, ts_ip, 22, ts_up),
                asyncio.to_thread(_probe_or_skip, pub_ip, 443, phys_up),
            )
            self._health_cache = {
                "physical": phys_res,
                "tailscale": ts_peer_res,
            }
            self._health_cache_ts = now_mono
        health = self._health_cache

        self.history["cpu"].append(cpu_pct)
        self.history["net_rx"].append(phys_rx)
        self.history["net_tx"].append(phys_tx)
        self.history["ts_rx"].append(ts_rx)
        self.history["ts_tx"].append(ts_tx)

        return {
            "ts": int(now_ts),
            "host_id": self.host_id,
            "uptime_sec": data.get("uptime_sec", 0),
            "host_label": self.cfg["label"],
            "cpu": {
                "percent": cpu_pct,
                "temp_c": None,
                "model": data.get("cpu_model", "CPU"),
                "cores": data.get("cpu_threads", 0),
                "threads": data.get("cpu_threads", 0),
                "history": list(self.history["cpu"]),
            },
            "memory": data["memory"],
            "gpu": {"available": False, "hidden": True},
            "disk": data["disk"],
            "network": {
                "physical": {
                    "iface": phys_iface,
                    "ip": self.cfg.get("public_ip"),
                    "online": phys_up,
                    "health_ok": health["physical"][0],
                    "latency_ms": health["physical"][1],
                    "rx_bps": phys_rx,
                    "tx_bps": phys_tx,
                    "rx_history": list(self.history["net_rx"]),
                    "tx_history": list(self.history["net_tx"]),
                },
                "tailscale": {
                    "iface": "tailscale0",
                    "ip": self.cfg.get("tailscale_ip"),
                    "host": self.cfg.get("tailscale_host") or self.host_id,
                    "online": ts_up,
                    "health_ok": health["tailscale"][0],
                    "latency_ms": health["tailscale"][1],
                    "rx_bps": ts_rx,
                    "tx_bps": ts_tx,
                    "rx_history": list(self.history["ts_rx"]),
                    "tx_history": list(self.history["ts_tx"]),
                },
                "clash": {
                    "online": False,
                    "hidden": True,
                    "rx_bps": 0.0,
                    "tx_bps": 0.0,
                    "connections": 0,
                    "rx_history": [],
                    "tx_history": [],
                },
            },
        }

    async def scan(self, force: bool = False) -> dict[str, Any]:
        now = time.monotonic()
        if not force and self._last_disc and (now - self._last_disc_mono) < 10.0:
            return self._last_disc

        async with self._disc_lock:
            now = time.monotonic()
            if not force and self._last_disc and (now - self._last_disc_mono) < 10.0:
                return self._last_disc

            t0 = time.monotonic()
            overrides = load_overrides()
            svc_ov: dict[str, Any] = overrides.get("services") or {}
            extra_env = {"HD_PM2_BIN": self.cfg.get("pm2_bin", "~/.local/lib/node_modules/pm2/bin/pm2")}
            raw = await asyncio.to_thread(self._run_remote_py, REMOTE_DISCOVERY_PY, 15.0, extra_env)
            data = json.loads(raw)

            services: list[dict[str, Any]] = []
            for svc in data.get("services") or []:
                ov_key = f"{self.host_id}:{svc['id']}"
                ov = svc_ov.get(ov_key) or svc_ov.get(svc["id"]) or {}
                if ov.get("hidden"):
                    continue
                svc["label"] = ov.get("label") or svc["name"]
                if ov.get("group") in ("app", "infra"):
                    svc["group"] = ov["group"]
                if ov.get("cwd"):
                    svc["cwd"] = ov["cwd"]
                svc["port_label"] = format_ports(svc.get("ports") or [])
                svc["route"] = (
                    (self.cfg.get("derper_host") or self.cfg.get("public_host"))
                    if svc["id"] == "derper"
                    else (self.cfg.get("public_host") if svc["id"] == "nginx" else None)
                )
                svc["custom_url"] = ov.get("url") or None
                raw_tags = ov.get("tags")
                svc["tags"] = [str(t).strip() for t in raw_tags if str(t).strip()] if isinstance(raw_tags, list) else []
                svc["url"] = ov.get("url") or None
                svc["protected"] = bool(ov.get("protected", svc["id"] in DEFAULT_PROTECTED_IDS or svc["group"] == "infra" or svc["id"] == "derper"))
                svc["allow_stop"] = True
                svc["warning"] = ov.get("warning") or (
                    f"停止 {self.host_id} 上的 {svc['label']} 可能会影响公网反代、中继或远程连接。" if svc["protected"] else None
                )
                svc["restart_warn_threshold"] = int(ov.get("restart_warn_threshold", 5))
                svc["restart_warn"] = False
                if svc["id"] == "nginx" and data.get("nginx_routes"):
                    svc["proxy_rules"] = [
                        {"location": r["location"], "target": r["target"]}
                        for r in data["nginx_routes"]
                    ]
                services.append(svc)

            order_map = {"running": 0, "errored": 1, "stopped": 2}
            services.sort(key=lambda s: (0 if s["group"] == "app" else 1, order_map.get(s["status"], 9), s["label"].lower()))

            jobs: list[dict[str, Any]] = []

            result = {
                "host_id": self.host_id,
                "scanned_at": int(time.time()),
                "duration_ms": int((time.monotonic() - t0) * 1000),
                "services": services,
                "jobs": jobs,
                "sources": data.get("sources") or [],
            }
            self._last_disc = result
            self._last_disc_mono = time.monotonic()
            return result

    async def perform_action(self, svc: dict[str, Any], action: str) -> dict[str, Any]:
        if action not in ("start", "stop", "restart"):
            raise ValueError(f"不支持的操作: {action}")
        src = svc["source"]
        target = str(svc.get("control_target") or svc["id"])

        if src == "pm2":
            pm2_bin = self.cfg.get("pm2_bin", "$HOME/.local/lib/node_modules/pm2/bin/pm2")
            remote_cmd = f'PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin" {pm2_bin} {action} {target}'
        elif src == "systemd":
            if not UNIT_RE.match(target):
                raise ValueError("非法的 systemd 单元名称")
            remote_cmd = f"sudo -n systemctl {action} {target}"
        else:
            raise ValueError(f"暂不支持远程操作来源: {src}")

        cmd = [*_ssh_base_args(self.ssh_target), remote_cmd]
        proc = await asyncio.to_thread(subprocess.run, cmd, capture_output=True, text=True, timeout=25.0)
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "远程操作失败").strip()[:280])
        await self.scan(force=True)
        return {"ok": True, "message": f"{self.host_id} 上的 {svc['label']} 已执行 {action}"}

    async def stream_logs(self, svc: dict[str, Any], stream: str = "stdout", lines: int = 120) -> AsyncIterator[str]:
        lines = max(20, min(500, lines))
        src = svc.get("source")
        target = str(svc.get("control_target") or svc["id"])

        if src == "systemd" and UNIT_RE.match(target):
            remote_cmd = f"journalctl -u {target} -n {lines} -f --no-pager"
        elif src == "pm2":
            log_path = svc.get("err_log") if stream == "stderr" else svc.get("out_log")
            if log_path:
                remote_cmd = f"tail -n {lines} -F {log_path}"
            else:
                yield f"[提示] {svc['id']} 暂无可追踪日志路径。"
                return
        else:
            yield "[提示] 暂无可用的实时日志源。"
            return

        proc = await asyncio.create_subprocess_exec(
            *_ssh_base_args(self.ssh_target),
            remote_cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        try:
            assert proc.stdout is not None
            while True:
                raw = await proc.stdout.readline()
                if not raw:
                    break
                yield raw.decode("utf-8", errors="replace").rstrip("\r\n")
        except asyncio.CancelledError:
            raise
        finally:
            if proc.returncode is None:
                try:
                    proc.terminate()
                    await asyncio.wait_for(proc.wait(), timeout=2.0)
                except Exception:
                    proc.kill()
