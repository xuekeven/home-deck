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

from .config import HOME_DIR, NVM_BIN, get_software_overrides
from .remote import _ssh_base_args


def _run_ver(cmd: list[str], env: dict[str, str] | None = None, timeout: float = 3.0) -> str:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=env)
        out = (proc.stdout or proc.stderr or "").strip()
        if not out:
            return "—"
        first = out.splitlines()[0].strip()
        return first[:48]
    except Exception:
        return "—"


def _proc_running(pattern: str) -> bool:
    try:
        p = subprocess.run(["pgrep", "-f", pattern], capture_output=True, text=True, timeout=2.0)
        return p.returncode == 0
    except Exception:
        return False


def _scan_local_sync() -> dict[str, Any]:
    t0 = time.monotonic()
    items: list[dict[str, Any]] = []
    env = os.environ.copy()
    env["PATH"] = f"{HOME_DIR / '.local/bin'}:{NVM_BIN}:/usr/local/go/bin:{env.get('PATH', '')}"

    def add(
        id_: str,
        name: str,
        category: str,
        path: Path | str,
        version: str,
        status: str,
        note: str,
    ) -> None:
        items.append(
            {
                "id": id_,
                "name": name,
                "category": category,
                "version": version,
                "status": status,
                "path": str(path),
                "note": note,
            }
        )

    # AI / Dev tools
    codex_bin = HOME_DIR / ".local/bin/codex"
    if codex_bin.exists():
        ver = _run_ver([str(codex_bin), "--version"], env=env)
        st = "常驻运行" if _proc_running(r"codex.*app-server") else "按需调用"
        add("codex", "Codex CLI", "AI / 开发工具", codex_bin, ver, st, "每天 08:00 由 weibo-assistant-digest 按需调用")

    agy_bin = HOME_DIR / ".local/bin/agy"
    if agy_bin.exists():
        ver = _run_ver([str(agy_bin), "--version"], env=env)
        st = "常驻运行" if _proc_running(r"agy\s+remote-control") else "已安装"
        add("agy", "Antigravity CLI (agy)", "AI / 开发工具", agy_bin, ver, st, "由 antigravity-cli-daemon 托管的远程助手")

    hub_dir = HOME_DIR / ".antigravity-hub-server"
    if hub_dir.exists():
        ver_dirs = sorted((hub_dir / "bin").iterdir()) if (hub_dir / "bin").exists() else []
        ver = ver_dirs[-1].name.replace("-x64", "") if ver_dirs else "—"
        st = "运行中" if _proc_running(r"antigravity-hub-server") else "按需启动"
        add("antigravity-hub", "Antigravity Hub Server", "AI / 开发工具", hub_dir, ver, st, "远程 IDE 服务端，连接时自动拉起")

    vscode_dir = HOME_DIR / ".vscode-server"
    if vscode_dir.exists():
        st = "运行中" if _proc_running(r"\.vscode-server") else "按需启动"
        add("vscode-server", "VS Code Remote Server", "AI / 开发工具", vscode_dir, "已安装", st, "本地 VS Code 连接远程开发时自动启动")

    # Runtimes & package managers
    uv_bin = HOME_DIR / ".local/bin/uv"
    if uv_bin.exists():
        ver = _run_ver([str(uv_bin), "--version"], env=env).replace("uv ", "")
        add("uv", "uv / uvx", "运行时 / 包管理", uv_bin, ver, "已安装", "Python 高速包管理与虚拟环境工具")

    node_bin = NVM_BIN / "node"
    if node_bin.exists():
        ver = _run_ver([str(node_bin), "--version"], env=env)
        add("node", "Node.js (nvm)", "运行时 / 包管理", node_bin, ver, "已安装", "通过 ~/.nvm 管理的 Node 运行时")

    pm2_script = NVM_BIN.parent / "lib/node_modules/pm2/bin/pm2"
    if pm2_script.exists() and node_bin.exists():
        ver = _run_ver([str(node_bin), str(pm2_script), "--version"], env=env)
        add("pm2", "PM2", "运行时 / 包管理", pm2_script, ver, "常驻运行", "托管 HomeDeck、投资札记、旅行助手等进程")

    pnpm_bin = NVM_BIN / "pnpm"
    if pnpm_bin.exists() and node_bin.exists():
        ver = _run_ver([str(node_bin), str(pnpm_bin), "--version"], env=env)
        add("pnpm", "pnpm", "运行时 / 包管理", pnpm_bin, ver, "已安装", "Node.js 全局包管理器")

    go_bin = Path("/usr/local/go/bin/go")
    if go_bin.exists():
        raw = _run_ver([str(go_bin), "version"], env=env)
        m = re.search(r"go[\d.]+", raw)
        add("go", "Go", "运行时 / 包管理", go_bin, m.group(0) if m else raw, "已安装", "Go 编译器工具链（已用于编译 derper）")

    # Standalone tools / browsers
    chrome_root = HOME_DIR / "browsers/chrome"
    if chrome_root.exists():
        versions = sorted(p.name.replace("linux-", "") for p in chrome_root.iterdir() if p.is_dir() and p.name.startswith("linux-"))
        ver = versions[-1] if versions else "—"
        st = "运行中" if _proc_running(r"chrome-linux64/chrome") else "已安装"
        add("chrome", "Chrome (headless)", "浏览器 / 工具", chrome_root, ver, st, "供 weibo-assistant-monitor 抓取微博群消息使用")

    speedtest_bin = Path("/usr/local/bin/speedtest")
    if speedtest_bin.exists():
        add("speedtest", "Speedtest CLI", "浏览器 / 工具", speedtest_bin, "已安装", "按需使用", "命令行网络测速工具")

    derper_bin = HOME_DIR / "go/bin/derper"
    if derper_bin.exists():
        add("derper-bin", "derper（编译产物）", "浏览器 / 工具", derper_bin, "v1.106.4", "未运行", "编译上传至 txserver 后留在本地的二进制文件")

    return {
        "host_id": "homeserver",
        "scanned_at": int(time.time()),
        "duration_ms": int((time.monotonic() - t0) * 1000),
        "items": items,
    }


REMOTE_SOFTWARE_PY = r"""
import json, os, re, shutil, subprocess, time
from pathlib import Path

HOME = Path.home()
items = []

def run_ver(cmd):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=3)
        out = (p.stdout or p.stderr or '').strip()
        return out.splitlines()[0].strip()[:48] if out else '—'
    except Exception:
        return '—'

def is_running(pat):
    try:
        return subprocess.run(['pgrep', '-f', pat], capture_output=True).returncode == 0
    except Exception:
        return False

def add(id_, name, category, path, version, status, note):
    items.append({'id': id_, 'name': name, 'category': category, 'path': str(path), 'version': version, 'status': status, 'note': note})

if (HOME / '.codex').exists():
    add('codex', 'Codex 数据', 'AI / 开发工具', HOME / '.codex', '已安装', '运行中' if is_running('codex') else '按需使用', 'Codex 配置与会话目录')
if (HOME / '.antigravity-hub-server').exists():
    add('antigravity-hub', 'Antigravity Hub Server', 'AI / 开发工具', HOME / '.antigravity-hub-server', '已安装', '运行中' if is_running('antigravity-hub-server') else '按需启动', '远程 IDE 服务端')
if (HOME / '.vscode-server').exists():
    add('vscode-server', 'VS Code Remote Server', 'AI / 开发工具', HOME / '.vscode-server', '已安装', '运行中' if is_running(r'\.vscode-server') else '按需启动', '远程开发连接时自动拉起')

node = shutil.which('node')
if node:
    add('node', 'Node.js', '运行时 / 包管理', node, run_ver([node, '--version']), '已安装', 'JavaScript 运行时')
pm2 = HOME / '.local/lib/node_modules/pm2/bin/pm2'
if pm2.exists():
    add('pm2', 'PM2', '运行时 / 包管理', pm2, run_ver([str(pm2), '--version']), '常驻运行', '托管 wework-send 服务')
py = shutil.which('python3')
if py:
    add('python3', 'Python 3', '运行时 / 包管理', py, run_ver([py, '--version']).replace('Python ', ''), '已安装', '系统 Python 运行时')

print(json.dumps({'host_id': 'txserver', 'scanned_at': int(time.time()), 'items': items}))
"""


class SoftwareScanner:
    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, dict[str, Any]]] = {}

    def _apply_overrides(self, hid: str, raw: dict[str, Any]) -> dict[str, Any]:
        ov_map = get_software_overrides(hid)
        if not ov_map:
            return raw
        merged_items: list[dict[str, Any]] = []
        for item in raw.get("items", []):
            ov = ov_map.get(item.get("id", "")) or {}
            if ov.get("hidden"):
                continue
            merged = dict(item)
            if ov.get("name"):
                merged["name"] = ov["name"]
            if ov.get("category"):
                merged["category"] = ov["category"]
            if "note" in ov:
                merged["note"] = ov["note"]
            merged_items.append(merged)
        return {**raw, "items": merged_items}

    async def scan(self, host_cfg: dict[str, Any], force: bool = False) -> dict[str, Any]:
        hid = host_cfg["id"]
        now = time.monotonic()
        cached = self._cache.get(hid)
        if not force and cached and (now - cached[0]) < 60.0:
            return self._apply_overrides(hid, cached[1])

        if host_cfg.get("type") == "ssh":
            t0 = time.monotonic()
            cmd = [*_ssh_base_args(host_cfg["ssh_target"]), "python3 -"]
            proc = await asyncio.to_thread(
                subprocess.run,
                cmd,
                input=REMOTE_SOFTWARE_PY,
                capture_output=True,
                text=True,
                timeout=15.0,
            )
            if proc.returncode != 0:
                raise RuntimeError((proc.stderr or proc.stdout or "远程软件扫描失败").strip()[:240])
            res = json.loads(proc.stdout)
            res["duration_ms"] = int((time.monotonic() - t0) * 1000)
        else:
            res = await asyncio.to_thread(_scan_local_sync)

        self._cache[hid] = (now, res)
        return self._apply_overrides(hid, res)
