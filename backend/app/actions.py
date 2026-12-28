from __future__ import annotations

import asyncio
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any, AsyncIterator

import httpx

from .config import DOCKER_SOCK, PM2_NODE, PM2_SCRIPT, user_systemd_env

UNIT_RE = re.compile(r"^[a-zA-Z0-9_.@-]+\.(service|timer)$")


def _pm2_cmd(*args: str) -> list[str]:
    if PM2_NODE.exists() and PM2_SCRIPT.exists():
        return [str(PM2_NODE), str(PM2_SCRIPT), *args]
    pm2 = shutil.which("pm2")
    if not pm2:
        raise RuntimeError("未找到 pm2 命令")
    return [pm2, *args]


async def perform_service_action(svc: dict[str, Any], action: str) -> dict[str, Any]:
    if action not in ("start", "stop", "restart"):
        raise ValueError(f"不支持的操作: {action}")

    sid = svc["id"]
    if action == "stop" and not svc.get("allow_stop", True):
        raise ValueError(f"{svc.get('label', sid)} 自身禁止停止，仅允许重启")

    src = svc["source"]
    target = svc.get("control_target") or sid

    if src == "docker":
        transport = httpx.AsyncHTTPTransport(uds=DOCKER_SOCK)
        async with httpx.AsyncClient(transport=transport, timeout=25.0, trust_env=False) as client:
            r = await client.post(f"http://docker/containers/{target}/{action}")
            if r.status_code not in (200, 204, 304):
                raise RuntimeError(f"Docker 操作失败 ({r.status_code}): {r.text[:200]}")
        return {"ok": True, "message": f"Docker 容器 {sid} 已执行 {action}"}

    if src == "pm2":
        pm2_env = os.environ.copy()
        if PM2_NODE.parent.exists():
            pm2_env["PATH"] = f"{PM2_NODE.parent}:{pm2_env.get('PATH', '')}"
        proc = await asyncio.to_thread(
            subprocess.run,
            _pm2_cmd(action, str(target)),
            capture_output=True,
            text=True,
            timeout=25.0,
            env=pm2_env,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "PM2 操作失败").strip()[:300])
        return {"ok": True, "message": f"PM2 服务 {sid} 已执行 {action}"}

    if src == "unstarted_pm2":
        if action != "start":
            raise ValueError("未启动项目仅支持执行 start")
        cfg = str(svc.get("config_file") or target)
        pm2_env = os.environ.copy()
        if PM2_NODE.parent.exists():
            pm2_env["PATH"] = f"{PM2_NODE.parent}:{pm2_env.get('PATH', '')}"
        proc = await asyncio.to_thread(
            subprocess.run,
            _pm2_cmd("start", cfg),
            capture_output=True,
            text=True,
            timeout=30.0,
            env=pm2_env,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "PM2 启动失败").strip()[:300])
        return {"ok": True, "message": f"已通过 PM2 启动 {sid}"}

    if src == "unstarted_compose":
        if action != "start":
            raise ValueError("未启动 Compose 项目仅支持执行 start")
        cfg = Path(str(svc.get("config_file") or target))
        proc = await asyncio.to_thread(
            subprocess.run,
            ["docker", "compose", "-f", str(cfg), "up", "-d"],
            capture_output=True,
            text=True,
            timeout=60.0,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "docker compose 启动失败").strip()[:300])
        return {"ok": True, "message": f"已通过 Docker Compose 启动 {sid}"}

    if src == "systemd":
        if not UNIT_RE.match(str(target)):
            raise ValueError("非法的 systemd 单元名称")
        proc = await asyncio.to_thread(
            subprocess.run,
            ["sudo", "-n", "systemctl", action, str(target)],
            capture_output=True,
            text=True,
            timeout=30.0,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "systemctl 操作失败").strip()[:300])
        return {"ok": True, "message": f"系统服务 {sid} 已执行 {action}"}

    if src == "systemd_user":
        if not UNIT_RE.match(str(target)):
            raise ValueError("非法的用户 systemd 单元名称")
        proc = await asyncio.to_thread(
            subprocess.run,
            ["systemctl", "--user", action, str(target)],
            capture_output=True,
            text=True,
            timeout=30.0,
            env=user_systemd_env(),
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "systemctl --user 操作失败").strip()[:300])
        return {"ok": True, "message": f"用户服务 {sid} 已执行 {action}"}

    raise ValueError(f"暂不支持控制来源: {src}")


async def run_job_now(job: dict[str, Any]) -> dict[str, Any]:
    jtype = job.get("type")
    target = job.get("control_target")
    if jtype == "user_timer" and target and UNIT_RE.match(target):
        proc = await asyncio.to_thread(
            subprocess.run,
            ["systemctl", "--user", "start", "--no-block", target],
            capture_output=True,
            text=True,
            timeout=15.0,
            env=user_systemd_env(),
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "触发失败").strip()[:300])
        return {"ok": True, "message": f"已触发 {job['name']} 后台执行"}
    if jtype == "system_timer" and target and UNIT_RE.match(target):
        proc = await asyncio.to_thread(
            subprocess.run,
            ["sudo", "-n", "systemctl", "start", "--no-block", target],
            capture_output=True,
            text=True,
            timeout=15.0,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "触发失败").strip()[:300])
        return {"ok": True, "message": f"已触发 {job['name']} 后台执行"}
    raise ValueError("该定时任务类型暂不支持一键手动触发（请展开查看规则）")


async def toggle_job_schedule(job: dict[str, Any], action: str) -> dict[str, Any]:
    if action not in ("start", "stop"):
        raise ValueError("无效的操作类型")
    jtype = job.get("type")
    jid = str(job.get("id") or "")
    verb = "enable" if action == "start" else "disable"
    verb_zh = "启用" if action == "start" else "停用"

    if jtype in ("user_timer", "system_timer"):
        timer_unit = jid if jid.endswith(".timer") else f"{jid}.timer"
        if not UNIT_RE.match(timer_unit):
            raise ValueError(f"无效的 timer 名称: {timer_unit}")
        if jtype == "user_timer":
            cmd = ["systemctl", "--user", verb, "--now", timer_unit]
            env = user_systemd_env()
        else:
            cmd = ["sudo", "-n", "systemctl", verb, "--now", timer_unit]
            env = None
        proc = await asyncio.to_thread(
            subprocess.run,
            cmd,
            capture_output=True,
            text=True,
            timeout=15.0,
            env=env,
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or f"{verb_zh}失败").strip()[:300])
        return {"ok": True, "message": f"已{verb_zh}定时任务「{job['name']}」"}

    if jtype == "crontab" and jid.startswith("cron-"):
        target_group = jid[len("cron-") :]

        def _toggle_cron() -> None:
            proc = subprocess.run(["crontab", "-l"], capture_output=True, text=True, timeout=5.0)
            if proc.returncode != 0:
                raise RuntimeError((proc.stderr or "读取 crontab 失败").strip()[:200])
            lines = (proc.stdout or "").splitlines()
            out_lines: list[str] = []
            cur_group = "custom"
            changed = 0
            for raw in lines:
                s = raw.strip()
                if s.startswith("# BEGIN "):
                    cur_group = s[len("# BEGIN ") :].replace("managed jobs", "").strip() or "managed"
                    out_lines.append(raw)
                    continue
                if s.startswith("# END "):
                    cur_group = "custom"
                    out_lines.append(raw)
                    continue
                if cur_group == target_group:
                    if action == "stop" and s and not s.startswith("#"):
                        out_lines.append(f"# HD_DISABLED {raw}")
                        changed += 1
                        continue
                    if action == "start" and s.startswith("# HD_DISABLED "):
                        idx = raw.index("# HD_DISABLED ")
                        out_lines.append(raw[:idx] + raw[idx + len("# HD_DISABLED ") :])
                        changed += 1
                        continue
                out_lines.append(raw)
            if changed == 0:
                return
            content = "\n".join(out_lines) + "\n"
            w = subprocess.run(["crontab", "-"], input=content, capture_output=True, text=True, timeout=5.0)
            if w.returncode != 0:
                raise RuntimeError((w.stderr or "写入 crontab 失败").strip()[:200])

        await asyncio.to_thread(_toggle_cron)
        return {"ok": True, "message": f"已{verb_zh} Crontab 任务组「{job['name']}」"}

    raise ValueError("该定时任务类型不支持启停计划")


async def stream_logs_for_target(
    item: dict[str, Any],
    kind: str,
    stream: str = "stdout",
    lines: int = 120,
) -> AsyncIterator[str]:
    """Yield plain log lines for SSE streaming."""
    lines = max(20, min(500, lines))
    env = os.environ.copy()
    cmd: list[str] | None = None

    if kind == "service":
        src = item.get("source")
        target = str(item.get("control_target") or item["id"])
        if src == "docker":
            cmd = ["docker", "logs", "--tail", str(lines), "-f", target]
        elif src == "pm2":
            log_path = item.get("err_log") if stream == "stderr" else item.get("out_log")
            if log_path and Path(log_path).exists():
                cmd = ["tail", "-n", str(lines), "-F", str(log_path)]
            else:
                cmd = _pm2_cmd("logs", target, "--lines", str(lines), "--nostream")
        elif src == "systemd":
            if UNIT_RE.match(target):
                cmd = ["journalctl", "-u", target, "-n", str(lines), "-f", "--no-pager"]
        elif src == "systemd_user":
            if UNIT_RE.match(target):
                cmd = ["journalctl", "--user", "-u", target, "-n", str(lines), "-f", "--no-pager"]
                env = user_systemd_env()
        elif src in ("unstarted_pm2", "unstarted_compose"):
            yield f"[提示] {item['id']} 尚未启动，点击「启动」后可查看实时日志。"
            return
    else:
        jtype = item.get("type")
        target = item.get("control_target")
        if jtype == "user_timer" and target and UNIT_RE.match(target):
            cmd = ["journalctl", "--user", "-u", target, "-n", str(lines), "-f", "--no-pager"]
            env = user_systemd_env()
        elif jtype == "system_timer" and target and UNIT_RE.match(target):
            cmd = ["journalctl", "-u", target, "-n", str(lines), "-f", "--no-pager"]
        elif item.get("log_hint") and Path(item["log_hint"]).exists():
            cmd = ["tail", "-n", str(lines), "-F", item["log_hint"]]

    if not cmd:
        yield "[提示] 暂无可用的实时日志源。"
        return

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
        env=env,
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
