from __future__ import annotations

import asyncio
import shutil
import socket
import subprocess
import time
from collections import deque
from pathlib import Path
from typing import Any

import httpx
import psutil

from .config import get_mihomo_secret, load_overrides


def _read_cpu_temp() -> float | None:
    hwmon_root = Path("/sys/class/hwmon")
    if not hwmon_root.exists():
        return None
    fallback: float | None = None
    for hw in sorted(hwmon_root.iterdir()):
        name_file = hw / "name"
        if not name_file.exists():
            continue
        name = name_file.read_text(encoding="utf-8", errors="ignore").strip().lower()
        for tfile in sorted(hw.glob("temp*_input")):
            try:
                val = int(tfile.read_text(encoding="utf-8").strip()) / 1000.0
            except Exception:
                continue
            if val <= 0 or val > 130:
                continue
            label_file = tfile.with_name(tfile.name.replace("_input", "_label"))
            label = label_file.read_text(encoding="utf-8", errors="ignore").strip().lower() if label_file.exists() else ""
            if "coretemp" in name or "k10temp" in name:
                if "package" in label:
                    return round(val, 1)
                fallback = fallback or round(val, 1)
            elif fallback is None and "thermal" in name:
                fallback = round(val, 1)
    return fallback


def _read_disk_type() -> str:
    try:
        for p in sorted(Path("/sys/block").iterdir()):
            if p.name.startswith(("nvme", "sd", "vd")):
                rot = p / "queue" / "rotational"
                if rot.exists():
                    return "HDD" if rot.read_text().strip() == "1" else "SSD"
    except Exception:
        pass
    return "Disk"


def _read_cpu_model() -> str:
    try:
        for line in Path("/proc/cpuinfo").read_text(encoding="utf-8", errors="ignore").splitlines():
            if line.startswith("model name"):
                raw = line.split(":", 1)[1].strip()
                raw = raw.replace("(R)", "").replace("(TM)", "").replace("CPU", "").strip()
                if "@" in raw:
                    raw = raw.split("@", 1)[0].strip()
                return " ".join(raw.split())
    except Exception:
        pass
    return "CPU"


def _get_iface_ip(iface: str) -> str | None:
    try:
        addrs = psutil.net_if_addrs().get(iface, [])
        for a in addrs:
            if a.family.name == "AF_INET":
                return a.address
    except Exception:
        pass
    return None


def _is_iface_up(iface: str) -> bool:
    try:
        stats = psutil.net_if_stats().get(iface)
        return bool(stats and stats.isup)
    except Exception:
        return False


def _tcp_probe_ms(host: str, port: int, timeout: float = 2.0) -> tuple[bool, int | None]:
    t0 = time.monotonic()
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True, int((time.monotonic() - t0) * 1000)
    except Exception:
        return False, None


class TelemetryCollector:
    def __init__(self) -> None:
        psutil.cpu_percent(interval=None)
        self.cpu_model = _read_cpu_model()
        self.cpu_cores = psutil.cpu_count(logical=False) or 0
        self.cpu_threads = psutil.cpu_count(logical=True) or 0
        self.disk_type = _read_disk_type()

        self._last_ts = time.monotonic()
        self._last_net = psutil.net_io_counters(pernic=True) or {}
        self._last_clash: tuple[float, int, int] | None = None
        self._last_gpu: tuple[float, dict[str, Any]] | None = None
        self._mihomo_secret_cache: tuple[float, str | None] = (0.0, None)
        self._health_cache_ts = 0.0
        self._health_cache: dict[str, tuple[bool, int | None]] = {
            "physical": (True, None),
            "tailscale": (True, None),
            "clash": (True, None),
        }

        self.history: dict[str, deque[float]] = {
            "cpu": deque(maxlen=24),
            "net_rx": deque(maxlen=24),
            "net_tx": deque(maxlen=24),
            "ts_rx": deque(maxlen=24),
            "ts_tx": deque(maxlen=24),
            "clash_rx": deque(maxlen=24),
            "clash_tx": deque(maxlen=24),
        }

    def _query_gpu(self) -> dict[str, Any]:
        now = time.monotonic()
        if self._last_gpu and (now - self._last_gpu[0]) < 10.0:
            return self._last_gpu[1]

        if not shutil.which("nvidia-smi"):
            res = {"available": False, "error": "未安装 nvidia-smi"}
            self._last_gpu = (now, res)
            return res
        try:
            proc = subprocess.run(
                [
                    "nvidia-smi",
                    "--query-gpu=name,temperature.gpu,memory.used,memory.total,utilization.gpu,driver_version",
                    "--format=csv,noheader,nounits",
                ],
                capture_output=True,
                text=True,
                timeout=8.0,
            )
            out = (proc.stdout or "").strip()
            err = (proc.stderr or "").strip()
            if proc.returncode != 0 or not out:
                msg = (out or err).splitlines()[0] if (out or err) else "读取失败"
                res = {"available": False, "error": msg}
            else:
                parts = [p.strip() for p in out.splitlines()[0].split(",")]
                name = parts[0].replace("NVIDIA GeForce ", "")
                res = {
                    "available": True,
                    "name": name,
                    "temp_c": float(parts[1]) if parts[1] not in ("", "[N/A]") else None,
                    "mem_used_mb": int(float(parts[2])),
                    "mem_total_mb": int(float(parts[3])),
                    "util_pct": float(parts[4]) if parts[4] not in ("", "[N/A]") else 0.0,
                    "driver_version": parts[5],
                }
        except Exception as exc:
            res = {"available": False, "error": str(exc)}
        self._last_gpu = (now, res)
        return res

    async def _query_clash(self, api_url: str, config_path: str | None, now: float) -> dict[str, Any]:
        if now - self._mihomo_secret_cache[0] > 60:
            self._mihomo_secret_cache = (now, get_mihomo_secret(config_path))
        secret = self._mihomo_secret_cache[1]
        headers = {"Authorization": f"Bearer {secret}"} if secret else {}
        try:
            async with httpx.AsyncClient(timeout=4.0, trust_env=False) as client:
                resp = await client.get(f"{api_url.rstrip('/')}/connections", headers=headers)
                if resp.status_code != 200:
                    return {
                        "online": False,
                        "rx_bps": 0.0,
                        "tx_bps": 0.0,
                        "connections": 0,
                        "error": f"HTTP {resp.status_code}",
                        "port_label": "端口7890",
                        "route": "/clash/",
                    }
                data = resp.json()
                rx_total = int(data.get("downloadTotal") or 0)
                tx_total = int(data.get("uploadTotal") or 0)
                conns = len(data.get("connections") or [])
                rx_bps = 0.0
                tx_bps = 0.0
                if self._last_clash is not None:
                    dt = max(now - self._last_clash[0], 0.2)
                    if rx_total >= self._last_clash[1]:
                        rx_bps = (rx_total - self._last_clash[1]) / dt
                    if tx_total >= self._last_clash[2]:
                        tx_bps = (tx_total - self._last_clash[2]) / dt
                self._last_clash = (now, rx_total, tx_total)
                return {
                    "online": True,
                    "rx_bps": round(rx_bps, 1),
                    "tx_bps": round(tx_bps, 1),
                    "connections": conns,
                    "port_label": "端口7890",
                    "route": "/clash/",
                }
        except Exception as exc:
            return {
                "online": False,
                "rx_bps": 0.0,
                "tx_bps": 0.0,
                "connections": 0,
                "error": repr(exc),
                "port_label": "端口7890",
                "route": "/clash/",
            }

    async def _probe_clash_http(self) -> tuple[bool, int | None]:
        t0 = time.monotonic()
        try:
            async with httpx.AsyncClient(proxy="http://127.0.0.1:7890", timeout=3.0, trust_env=False) as client:
                resp = await client.get("http://www.gstatic.com/generate_204")
                if resp.status_code in (200, 204):
                    return True, int((time.monotonic() - t0) * 1000)
                return False, None
        except Exception:
            return False, None

    async def _get_network_health(
        self,
        now: float,
        phys_up: bool,
        ts_up: bool,
        clash_online: bool,
        ts_probe_target: str | None = None,
    ) -> dict[str, tuple[bool, int | None]]:
        if self._health_cache_ts > 0 and (now - self._health_cache_ts) < 30.0:
            return self._health_cache

        def _probe_phys() -> tuple[bool, int | None]:
            if not phys_up:
                return False, None
            ok, ms = _tcp_probe_ms("223.5.5.5", 53, 2.0)
            if ok:
                return ok, ms
            return _tcp_probe_ms("119.29.29.29", 53, 2.0)

        def _probe_ts() -> tuple[bool, int | None]:
            if not ts_up or not ts_probe_target:
                return (ts_up, None)
            if ":" in ts_probe_target:
                host, port_str = ts_probe_target.rsplit(":", 1)
                try:
                    return _tcp_probe_ms(host.strip(), int(port_str), 2.0)
                except ValueError:
                    return (ts_up, None)
            return _tcp_probe_ms(ts_probe_target.strip(), 22, 2.0)

        async def _probe_clash() -> tuple[bool, int | None]:
            if not clash_online:
                return False, None
            return await self._probe_clash_http()

        phys_res, ts_res, clash_res = await asyncio.gather(
            asyncio.to_thread(_probe_phys),
            asyncio.to_thread(_probe_ts),
            _probe_clash(),
        )
        self._health_cache = {
            "physical": phys_res,
            "tailscale": ts_res,
            "clash": clash_res,
        }
        self._health_cache_ts = now
        return self._health_cache

    async def snapshot(self) -> dict[str, Any]:
        ov = load_overrides()
        phys_iface = ov.get("physical_interface") or "enp8s0"
        ts_iface = ov.get("tailscale_interface") or "tailscale0"
        mihomo_api = ov.get("mihomo_api_url") or "http://127.0.0.1:9091"
        mihomo_cfg = ov.get("mihomo_config_path")
        ts_probe_target = ov.get("tailscale_probe_target")
        public_host = (ov.get("public_base_url") or "").replace("https://", "").replace("http://", "").strip("/")

        now = time.monotonic()
        dt = max(now - self._last_ts, 0.2)

        cpu_pct = round(psutil.cpu_percent(interval=None), 1)
        cpu_temp = _read_cpu_temp()
        vm = psutil.virtual_memory()
        sw = psutil.swap_memory()
        disk = psutil.disk_usage("/")

        cur_net = psutil.net_io_counters(pernic=True) or {}

        def iface_rates(name: str) -> tuple[float, float, bool]:
            cur = cur_net.get(name)
            prev = self._last_net.get(name)
            up = _is_iface_up(name) and cur is not None
            if not cur or not prev:
                return 0.0, 0.0, up
            rx = max(0, cur.bytes_recv - prev.bytes_recv) / dt
            tx = max(0, cur.bytes_sent - prev.bytes_sent) / dt
            return round(rx, 1), round(tx, 1), up

        # Auto-pick physical interface if configured one is absent
        if phys_iface not in cur_net:
            for cand in cur_net:
                if cand.startswith(("en", "eth", "wl")):
                    phys_iface = cand
                    break

        phys_rx, phys_tx, phys_up = iface_rates(phys_iface)
        ts_rx, ts_tx, ts_up = iface_rates(ts_iface)
        self._last_net = cur_net
        self._last_ts = now

        gpu, clash = await asyncio.gather(
            asyncio.to_thread(self._query_gpu),
            self._query_clash(mihomo_api, mihomo_cfg, now),
        )
        health = await self._get_network_health(now, phys_up, ts_up, bool(clash.get("online")), ts_probe_target)

        self.history["cpu"].append(cpu_pct)
        self.history["net_rx"].append(phys_rx)
        self.history["net_tx"].append(phys_tx)
        self.history["ts_rx"].append(ts_rx)
        self.history["ts_tx"].append(ts_tx)
        self.history["clash_rx"].append(clash.get("rx_bps", 0.0))
        self.history["clash_tx"].append(clash.get("tx_bps", 0.0))

        uptime_sec = int(time.time() - psutil.boot_time())

        return {
            "ts": int(time.time()),
            "uptime_sec": uptime_sec,
            "host_label": ov.get("host_label") or "homeserver · Ubuntu 24.04",
            "cpu": {
                "percent": cpu_pct,
                "temp_c": cpu_temp,
                "model": self.cpu_model,
                "cores": self.cpu_cores,
                "threads": self.cpu_threads,
                "history": list(self.history["cpu"]),
            },
            "memory": {
                "used_bytes": vm.used,
                "total_bytes": vm.total,
                "available_bytes": vm.available,
                "percent": round(vm.percent, 1),
                "swap_used_bytes": sw.used,
                "swap_total_bytes": sw.total,
            },
            "gpu": gpu,
            "disk": {
                "used_bytes": disk.used,
                "total_bytes": disk.total,
                "free_bytes": disk.free,
                "percent": round(disk.percent, 1),
                "type": self.disk_type,
            },
            "network": {
                "physical": {
                    "iface": phys_iface,
                    "ip": _get_iface_ip(phys_iface),
                    "online": phys_up,
                    "health_ok": health["physical"][0],
                    "latency_ms": health["physical"][1],
                    "rx_bps": phys_rx,
                    "tx_bps": phys_tx,
                    "rx_history": list(self.history["net_rx"]),
                    "tx_history": list(self.history["net_tx"]),
                },
                "tailscale": {
                    "iface": ts_iface,
                    "ip": _get_iface_ip(ts_iface),
                    "host": public_host,
                    "online": ts_up,
                    "health_ok": health["tailscale"][0],
                    "latency_ms": health["tailscale"][1],
                    "rx_bps": ts_rx,
                    "tx_bps": ts_tx,
                    "rx_history": list(self.history["ts_rx"]),
                    "tx_history": list(self.history["ts_tx"]),
                },
                "clash": {
                    **clash,
                    "health_ok": health["clash"][0],
                    "latency_ms": health["clash"][1],
                    "rx_history": list(self.history["clash_rx"]),
                    "tx_history": list(self.history["clash_tx"]),
                },
            },
        }
