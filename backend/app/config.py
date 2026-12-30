from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
OVERRIDES_PATH = REPO_ROOT / "overrides.yaml"
PREFERENCES_PATH = REPO_ROOT / "preferences.json"
FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"
HOME_DIR = Path.home()
REPOS_DIR = HOME_DIR / "repos"


def _detect_nvm_bin() -> Path:
    nvm_versions = HOME_DIR / ".nvm" / "versions" / "node"
    if nvm_versions.exists():
        dirs = sorted(p for p in nvm_versions.iterdir() if p.is_dir())
        if dirs:
            return dirs[-1] / "bin"
    return HOME_DIR / ".local" / "bin"


NVM_BIN = _detect_nvm_bin()
PM2_NODE = NVM_BIN / "node"
PM2_SCRIPT = NVM_BIN.parent / "lib" / "node_modules" / "pm2" / "bin" / "pm2"
DOCKER_SOCK = "/var/run/docker.sock"

SYSTEMD_INFRA_ALLOWLIST = {
    "nginx.service",
    "tailscaled.service",
    "docker.service",
    "ssh.service",
    "cron.service",
}

DEFAULT_PROTECTED_IDS = {
    "postgresql-home",
    "mysql-server",
    "nginx",
    "tailscaled",
    "docker",
    "ssh",
    "cron",
    "mihomo",
    "home-deck",
    "derper",
}

DEFAULT_HOSTS: list[dict[str, Any]] = [
    {
        "id": "homeserver",
        "label": "homeserver · Local",
        "short_label": "homeserver",
        "type": "local",
    },
]


def get_hosts() -> list[dict[str, Any]]:
    ov = load_overrides()
    custom = ov.get("hosts")
    if isinstance(custom, list) and custom:
        return custom
    return DEFAULT_HOSTS


def load_overrides() -> dict[str, Any]:
    if not OVERRIDES_PATH.exists():
        return {"services": {}}
    try:
        data = yaml.safe_load(OVERRIDES_PATH.read_text(encoding="utf-8")) or {}
        if not isinstance(data, dict):
            return {"services": {}}
        data.setdefault("services", {})
        return data
    except Exception:
        return {"services": {}}


def get_overrides_raw() -> str:
    if not OVERRIDES_PATH.exists():
        return "services: {}\n"
    return OVERRIDES_PATH.read_text(encoding="utf-8")


def save_overrides_raw(content: str) -> dict[str, Any]:
    parsed = yaml.safe_load(content)
    if parsed is None:
        parsed = {}
    if not isinstance(parsed, dict):
        raise ValueError("overrides.yaml 根节点必须是键值对象（mapping）")
    OVERRIDES_PATH.write_text(content, encoding="utf-8")
    return parsed


def update_service_label(key: str, label: str) -> dict[str, Any]:
    data = load_overrides()
    services = data.setdefault("services", {})
    entry = services.get(key)
    if not isinstance(entry, dict):
        entry = {}
    clean = label.strip()
    if clean:
        entry["label"] = clean
        services[key] = entry
    else:
        entry.pop("label", None)
        if entry:
            services[key] = entry
        else:
            services.pop(key, None)
    OVERRIDES_PATH.write_text(
        yaml.safe_dump(data, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    return {"ok": True, "key": key, "label": clean}


def update_service_override(key: str, updates: dict[str, Any], reset: bool = False) -> dict[str, Any]:
    data = load_overrides()
    services = data.setdefault("services", {})
    if reset:
        services.pop(key, None)
    else:
        entry = services.get(key)
        if not isinstance(entry, dict):
            entry = {}
        for field in ("label", "group", "url", "cwd", "warning", "protected", "hidden", "restart_warn_threshold", "tags"):
            if field not in updates:
                continue
            val = updates[field]
            if field == "tags":
                cleaned = [str(t).strip() for t in (val or []) if str(t).strip()]
                if cleaned:
                    entry["tags"] = cleaned
                else:
                    entry.pop("tags", None)
            elif isinstance(val, str):
                val = val.strip()
                if val == "":
                    entry.pop(field, None)
                else:
                    entry[field] = val
            elif val is None:
                entry.pop(field, None)
            else:
                entry[field] = val
        if entry:
            services[key] = entry
        else:
            services.pop(key, None)
    OVERRIDES_PATH.write_text(
        yaml.safe_dump(data, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    return {"ok": True, "key": key, "entry": services.get(key, {})}


def update_job_override(key: str, updates: dict[str, Any], reset: bool = False) -> dict[str, Any]:
    data = load_overrides()
    jobs = data.setdefault("jobs", {})
    if reset:
        jobs.pop(key, None)
    else:
        entry = jobs.get(key)
        if not isinstance(entry, dict):
            entry = {}
        for field in ("label", "description", "hidden"):
            if field not in updates:
                continue
            val = updates[field]
            if isinstance(val, str):
                val = val.strip()
                if field == "note":
                    entry[field] = val
                elif val == "":
                    entry.pop(field, None)
                else:
                    entry[field] = val
            elif val is None:
                entry.pop(field, None)
            else:
                entry[field] = val
        if entry:
            jobs[key] = entry
        else:
            jobs.pop(key, None)
    OVERRIDES_PATH.write_text(
        yaml.safe_dump(data, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    return {"ok": True, "key": key, "entry": jobs.get(key, {})}


def get_software_overrides(host_id: str) -> dict[str, dict[str, Any]]:
    data = load_overrides()
    sw = data.get("software") or {}
    host_sw = sw.get(host_id) or {}
    return host_sw if isinstance(host_sw, dict) else {}


def update_software_override(host_id: str, key: str, updates: dict[str, Any], reset: bool = False) -> dict[str, Any]:
    data = load_overrides()
    sw = data.setdefault("software", {})
    host_sw = sw.setdefault(host_id, {})
    if reset:
        host_sw.pop(key, None)
    else:
        entry = host_sw.get(key)
        if not isinstance(entry, dict):
            entry = {}
        for field in ("name", "category", "note", "hidden"):
            if field not in updates:
                continue
            val = updates[field]
            if isinstance(val, str):
                val = val.strip()
                if field == "note":
                    entry[field] = val
                elif val == "":
                    entry.pop(field, None)
                else:
                    entry[field] = val
            elif val is None:
                entry.pop(field, None)
            else:
                entry[field] = val
        if entry:
            host_sw[key] = entry
        else:
            host_sw.pop(key, None)
    if not host_sw:
        sw.pop(host_id, None)
    if not sw:
        data.pop("software", None)
    OVERRIDES_PATH.write_text(
        yaml.safe_dump(data, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    return {"ok": True, "host": host_id, "key": key, "entry": host_sw.get(key, {})}


def get_host_order(host_id: str, group: str) -> list[str]:
    data = load_overrides()
    orders = data.get("orders") or {}
    host_orders = orders.get(host_id) or {}
    val = host_orders.get(group)
    return [str(x) for x in val] if isinstance(val, list) else []


def save_host_order(host_id: str, group: str, ids: list[str]) -> dict[str, Any]:
    data = load_overrides()
    orders = data.setdefault("orders", {})
    host_orders = orders.setdefault(host_id, {})
    if ids:
        host_orders[group] = [str(x) for x in ids]
    else:
        host_orders.pop(group, None)
    OVERRIDES_PATH.write_text(
        yaml.safe_dump(data, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    return {"ok": True, "host": host_id, "group": group, "order": ids}


_ALLOWED_PREF_KEYS = {
    "host",
    "theme",
    "collapsed_app",
    "collapsed_infra",
    "collapsed_jobs",
    "collapsed_software",
    "app_col_widths",
    "infra_col_widths",
    "jobs_col_widths",
    "software_col_widths",
    "app_col_order",
    "infra_col_order",
    "jobs_col_order",
    "software_col_order",
    "software_categories",
}


def load_preferences() -> dict[str, Any]:
    if not PREFERENCES_PATH.exists():
        return {}
    try:
        data = json.loads(PREFERENCES_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def update_preferences(patch: dict[str, Any]) -> dict[str, Any]:
    data = load_preferences()
    for key, val in patch.items():
        if key not in _ALLOWED_PREF_KEYS:
            continue
        if val is None:
            data.pop(key, None)
        else:
            data[key] = val
    tmp_path = PREFERENCES_PATH.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp_path, PREFERENCES_PATH)
    return data


def user_systemd_env() -> dict[str, str]:
    env = os.environ.copy()
    uid = os.getuid()
    runtime_dir = env.get("XDG_RUNTIME_DIR") or f"/run/user/{uid}"
    env["XDG_RUNTIME_DIR"] = runtime_dir
    if "DBUS_SESSION_BUS_ADDRESS" not in env:
        bus = Path(runtime_dir) / "bus"
        if bus.exists():
            env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={bus}"
    return env


def get_mihomo_secret(config_path: str | None) -> str | None:
    if not config_path:
        return None
    p = Path(config_path)
    if not p.exists():
        return None
    try:
        for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
            stripped = line.strip()
            if stripped.startswith("secret:"):
                val = stripped.split(":", 1)[1].strip().strip("'\"")
                return val or None
            if stripped and not line.startswith((" ", "\t", "#")):
                # Only scan top-level keys lightly after finding past header if huge
                continue
    except Exception:
        return None
    return None
