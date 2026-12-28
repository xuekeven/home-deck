from __future__ import annotations

import asyncio
import json
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .actions import perform_service_action, run_job_now, stream_logs_for_target, toggle_job_schedule
from .config import FRONTEND_DIST, get_host_order, get_hosts, get_overrides_raw, load_preferences, save_host_order, save_overrides_raw, update_job_override, update_preferences, update_service_label, update_service_override, update_software_override
from .discovery import DiscoveryEngine
from .remote import RemoteHostManager
from .software import SoftwareScanner
from .telemetry import TelemetryCollector

app = FastAPI(title="HomeDeck API", version="1.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

telemetry = TelemetryCollector()
discovery = DiscoveryEngine()
software_scanner = SoftwareScanner()
remote_managers: dict[str, RemoteHostManager] = {}


def _get_host_cfg(host_id: str | None) -> dict[str, Any]:
    hosts = get_hosts()
    if not host_id:
        return hosts[0]
    found = next((h for h in hosts if h["id"] == host_id), None)
    if not found:
        raise HTTPException(status_code=404, detail=f"未找到服务器: {host_id}")
    return found


def _get_remote(cfg: dict[str, Any]) -> RemoteHostManager:
    hid = cfg["id"]
    if hid not in remote_managers:
        remote_managers[hid] = RemoteHostManager(cfg)
    return remote_managers[hid]


class ActionRequest(BaseModel):
    confirmed: bool = False


class OverridesRequest(BaseModel):
    content: str


class RenameRequest(BaseModel):
    label: str


class OrderRequest(BaseModel):
    ids: list[str]


class ServiceEditRequest(BaseModel):
    label: str | None = None
    group: str | None = None
    url: str | None = None
    cwd: str | None = None
    warning: str | None = None
    protected: bool | None = None
    hidden: bool | None = None
    restart_warn_threshold: int | None = None
    tags: list[str] | None = None
    reset: bool = False


class JobEditRequest(BaseModel):
    label: str | None = None
    description: str | None = None
    hidden: bool | None = None
    reset: bool = False


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "service": "home-deck"}


@app.get("/api/hosts")
async def list_hosts() -> dict[str, Any]:
    return {
        "hosts": [
            {
                "id": h["id"],
                "label": h["label"],
                "short_label": h.get("short_label", h["id"]),
                "type": h.get("type", "local"),
            }
            for h in get_hosts()
        ]
    }


@app.get("/api/telemetry")
async def get_telemetry(host: str | None = Query(None)) -> dict[str, Any]:
    cfg = _get_host_cfg(host)
    if cfg.get("type") == "ssh":
        try:
            return await _get_remote(cfg).telemetry_snapshot()
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"连接 {cfg['id']} 失败: {exc}")
    snap = await telemetry.snapshot()
    snap["host_id"] = cfg["id"]
    return snap


@app.get("/api/telemetry/stream")
async def stream_telemetry(request: Request, host: str | None = Query(None)) -> StreamingResponse:
    cfg = _get_host_cfg(host)

    async def event_gen():
        while True:
            if await request.is_disconnected():
                break
            try:
                if cfg.get("type") == "ssh":
                    snap = await _get_remote(cfg).telemetry_snapshot()
                else:
                    snap = await telemetry.snapshot()
                    snap["host_id"] = cfg["id"]
                yield f"data: {json.dumps(snap, ensure_ascii=False)}\n\n"
            except Exception as exc:
                yield f"data: {json.dumps({'error': str(exc), 'host_id': cfg['id']}, ensure_ascii=False)}\n\n"
            await asyncio.sleep(3.0)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/discovery")
async def get_discovery(force: bool = Query(False), host: str | None = Query(None)) -> dict[str, Any]:
    cfg = _get_host_cfg(host)
    if cfg.get("type") == "ssh":
        try:
            res = await _get_remote(cfg).scan(force=force)
            return {
                **res,
                "orders": {
                    "app": get_host_order(cfg["id"], "app"),
                    "infra": get_host_order(cfg["id"], "infra"),
                    "jobs": get_host_order(cfg["id"], "jobs"),
                    "software": get_host_order(cfg["id"], "software"),
                },
            }
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"扫描 {cfg['id']} 失败: {exc}")
    res = await discovery.scan(force=force)
    return {
        **res,
        "host_id": cfg["id"],
        "orders": {
            "app": get_host_order(cfg["id"], "app"),
            "infra": get_host_order(cfg["id"], "infra"),
            "jobs": get_host_order(cfg["id"], "jobs"),
            "software": get_host_order(cfg["id"], "software"),
        },
    }


@app.post("/api/services/{service_id}/{action}")
async def service_action(
    service_id: str,
    action: str,
    payload: ActionRequest,
    host: str | None = Query(None),
) -> JSONResponse:
    cfg = _get_host_cfg(host)
    if cfg.get("type") == "ssh":
        mgr = _get_remote(cfg)
        data = await mgr.scan(force=False)
        svc = next((s for s in data["services"] if s["id"] == service_id), None)
        if not svc:
            raise HTTPException(status_code=404, detail=f"未找到服务: {service_id}")
        if svc.get("protected") and action in ("stop", "restart") and not payload.confirmed:
            return JSONResponse(
                status_code=409,
                content={
                    "ok": False,
                    "require_confirm": True,
                    "warning": svc.get("warning") or "该服务受保护，请二次确认后执行。",
                },
            )
        try:
            res = await mgr.perform_action(svc, action)
            return JSONResponse(status_code=200, content=res)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    data = await discovery.scan(force=False)
    svc = next((s for s in data["services"] if s["id"] == service_id), None)
    if not svc:
        raise HTTPException(status_code=404, detail=f"未找到服务: {service_id}")

    if action == "stop" and not svc.get("allow_stop", True):
        raise HTTPException(status_code=400, detail=f"{svc['label']} 自身禁止停止，仅允许重启")

    if svc.get("protected") and action in ("stop", "restart") and not payload.confirmed:
        return JSONResponse(
            status_code=409,
            content={
                "ok": False,
                "require_confirm": True,
                "warning": svc.get("warning") or "该服务受保护，请二次确认后执行。",
            },
        )

    try:
        res = await perform_service_action(svc, action)
        await discovery.scan(force=True)
        return JSONResponse(status_code=200, content=res)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.patch("/api/jobs/{job_id}")
async def edit_job(
    job_id: str,
    payload: JobEditRequest,
    host: str | None = Query(None),
) -> dict[str, Any]:
    cfg = _get_host_cfg(host)
    hid = cfg["id"]
    ov_key = job_id if hid == "homeserver" else f"{hid}:{job_id}"
    updates = payload.model_dump(exclude={"reset"}, exclude_unset=True)
    try:
        res = update_job_override(ov_key, updates, reset=payload.reset)
        if cfg.get("type") == "ssh":
            await _get_remote(cfg).scan(force=True)
        else:
            await discovery.scan(force=True)
        return {**res, "message": "已恢复默认任务信息" if payload.reset else "定时任务配置已保存"}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/jobs/{job_id}/run")
async def trigger_job(job_id: str, host: str | None = Query(None)) -> dict[str, Any]:
    cfg = _get_host_cfg(host)
    if cfg.get("type") == "ssh":
        raise HTTPException(status_code=400, detail="远程规则暂不支持一键触发")
    data = await discovery.scan(force=False)
    job = next((j for j in data["jobs"] if j["id"] == job_id), None)
    if not job:
        raise HTTPException(status_code=404, detail=f"未找到定时任务: {job_id}")
    try:
        return await run_job_now(job)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/jobs/{job_id}/{action}")
async def job_schedule_action(
    job_id: str,
    action: str,
    host: str | None = Query(None),
) -> dict[str, Any]:
    if action not in ("start", "stop"):
        raise HTTPException(status_code=400, detail="不支持的任务操作")
    cfg = _get_host_cfg(host)
    if cfg.get("type") == "ssh":
        raise HTTPException(status_code=400, detail="远程任务暂不支持启停计划")
    data = await discovery.scan(force=False)
    job = next((j for j in data["jobs"] if j["id"] == job_id), None)
    if not job:
        raise HTTPException(status_code=404, detail=f"未找到定时任务: {job_id}")
    try:
        res = await toggle_job_schedule(job, action)
        await discovery.scan(force=True)
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/api/logs/stream")
async def stream_logs(
    request: Request,
    kind: str = Query("service"),
    target_id: str = Query(..., alias="id"),
    stream: str = Query("stdout"),
    lines: int = Query(120),
    host: str | None = Query(None),
) -> StreamingResponse:
    cfg = _get_host_cfg(host)
    if cfg.get("type") == "ssh":
        mgr = _get_remote(cfg)
        data = await mgr.scan(force=False)
        item = next((s for s in data["services"] if s["id"] == target_id), None)
        if not item:
            raise HTTPException(status_code=404, detail=f"未找到目标: {target_id}")

        async def remote_gen():
            async for line in mgr.stream_logs(item, stream=stream, lines=lines):
                if await request.is_disconnected():
                    break
                yield f"data: {json.dumps({'line': line}, ensure_ascii=False)}\n\n"

        return StreamingResponse(
            remote_gen(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    data = await discovery.scan(force=False)
    if kind == "service":
        item = next((s for s in data["services"] if s["id"] == target_id), None)
    else:
        item = next((j for j in data["jobs"] if j["id"] == target_id), None)
    if not item:
        raise HTTPException(status_code=404, detail=f"未找到目标: {target_id}")

    async def event_gen():
        async for line in stream_logs_for_target(item, kind=kind, stream=stream, lines=lines):
            if await request.is_disconnected():
                break
            yield f"data: {json.dumps({'line': line}, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.patch("/api/services/{service_id}/label")
async def rename_service(
    service_id: str,
    payload: RenameRequest,
    host: str | None = Query(None),
) -> dict[str, Any]:
    cfg = _get_host_cfg(host)
    hid = cfg["id"]
    ov_key = service_id if hid == "homeserver" else f"{hid}:{service_id}"
    try:
        res = update_service_label(ov_key, payload.label)
        if cfg.get("type") == "ssh":
            await _get_remote(cfg).scan(force=True)
        else:
            await discovery.scan(force=True)
        return {**res, "message": "显示名称已更新"}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.patch("/api/services/{service_id}")
async def edit_service(
    service_id: str,
    payload: ServiceEditRequest,
    host: str | None = Query(None),
) -> dict[str, Any]:
    cfg = _get_host_cfg(host)
    hid = cfg["id"]
    ov_key = service_id if hid == "homeserver" else f"{hid}:{service_id}"
    updates = payload.model_dump(exclude={"reset"}, exclude_unset=True)
    if updates.get("group") and updates["group"] not in ("app", "infra"):
        raise HTTPException(status_code=400, detail="group 必须是 app 或 infra")
    try:
        res = update_service_override(ov_key, updates, reset=payload.reset)
        if cfg.get("type") == "ssh":
            await _get_remote(cfg).scan(force=True)
        else:
            await discovery.scan(force=True)
        return {**res, "message": "已恢复默认配置" if payload.reset else "服务配置已保存"}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.put("/api/order")
async def update_order(
    payload: OrderRequest,
    host: str | None = Query(None),
    group: str = Query("app"),
) -> dict[str, Any]:
    if group not in ("app", "infra", "jobs", "software"):
        raise HTTPException(status_code=400, detail="group 必须是 app、infra、jobs 或 software")
    cfg = _get_host_cfg(host)
    res = save_host_order(cfg["id"], group, payload.ids)
    return {**res, "message": "顺序已保存"}


@app.get("/api/preferences")
async def get_preferences() -> dict[str, Any]:
    return load_preferences()


@app.patch("/api/preferences")
async def patch_preferences(payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="无效的偏好设置数据")
    return update_preferences(payload)


class SoftwareOverrideRequest(BaseModel):
    name: str | None = None
    category: str | None = None
    note: str | None = None
    hidden: bool | None = None
    reset: bool = False


@app.get("/api/software")
async def get_software(force: bool = Query(False), host: str | None = Query(None)) -> dict[str, Any]:
    cfg = _get_host_cfg(host)
    try:
        return await software_scanner.scan(cfg, force=force)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"扫描 {cfg['id']} 安装软件失败: {exc}")


@app.patch("/api/software/{software_id}")
async def patch_software(
    software_id: str,
    payload: SoftwareOverrideRequest,
    host: str | None = Query(None),
) -> dict[str, Any]:
    cfg = _get_host_cfg(host)
    try:
        updates = payload.model_dump(exclude_none=True, exclude={"reset"})
        res = update_software_override(cfg["id"], software_id, updates, reset=payload.reset)
        return {**res, "message": "已恢复默认配置" if payload.reset else "软件信息已保存"}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/api/overrides")
async def read_overrides() -> dict[str, str]:
    return {"content": get_overrides_raw()}


@app.put("/api/overrides")
async def update_overrides(payload: OverridesRequest) -> dict[str, Any]:
    try:
        save_overrides_raw(payload.content)
        await discovery.scan(force=True)
        for mgr in remote_managers.values():
            await mgr.scan(force=True)
        return {"ok": True, "message": "overrides.yaml 已保存并重新扫描"}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"YAML 格式错误: {exc}")


if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/favicon.ico")
    async def serve_favicon():
        svg_path = FRONTEND_DIST / "favicon.svg"
        if svg_path.is_file():
            return FileResponse(str(svg_path), media_type="image/svg+xml")
        raise HTTPException(status_code=404, detail="Not found")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        cand = FRONTEND_DIST / full_path
        if full_path and cand.is_file():
            return FileResponse(str(cand))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
