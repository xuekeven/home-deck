import type { DiscoveryResponse, HostInfo, SoftwareResponse, TelemetrySnapshot, UiPreferences } from './types';

// Works seamlessly under both /deck/ and /
export function apiUrl(path: string): string {
  const clean = path.replace(/^\/+/, '');
  return `./${clean}`;
}

export async function fetchHosts(): Promise<HostInfo[]> {
  const res = await fetch(apiUrl('api/hosts'));
  if (!res.ok) throw new Error(`读取服务器列表失败 (${res.status})`);
  const data = await res.json();
  return data.hosts || [];
}

export async function fetchDiscovery(host: string, force = false): Promise<DiscoveryResponse> {
  const q = new URLSearchParams({ host });
  if (force) q.set('force', 'true');
  const res = await fetch(apiUrl(`api/discovery?${q.toString()}`));
  if (!res.ok) throw new Error(`自动发现失败 (${res.status})`);
  return res.json();
}

export async function fetchSoftware(host: string, force = false): Promise<SoftwareResponse> {
  const q = new URLSearchParams({ host });
  if (force) q.set('force', 'true');
  const res = await fetch(apiUrl(`api/software?${q.toString()}`));
  if (!res.ok) throw new Error(`扫描安装软件失败 (${res.status})`);
  return res.json();
}

export async function fetchTelemetry(host: string): Promise<TelemetrySnapshot> {
  const res = await fetch(apiUrl(`api/telemetry?host=${encodeURIComponent(host)}`));
  if (!res.ok) throw new Error(`读取指标失败 (${res.status})`);
  return res.json();
}

export async function postServiceAction(
  host: string,
  id: string,
  action: 'start' | 'stop' | 'restart',
  confirmed = false,
): Promise<{ ok: boolean; message?: string; require_confirm?: boolean; warning?: string }> {
  const res = await fetch(
    apiUrl(`api/services/${encodeURIComponent(id)}/${action}?host=${encodeURIComponent(host)}`),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmed }),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (res.status === 409 && data.require_confirm) {
    return data;
  }
  if (!res.ok) {
    throw new Error(data.detail || `操作失败 (${res.status})`);
  }
  return data;
}

export async function postRunJob(host: string, id: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(apiUrl(`api/jobs/${encodeURIComponent(id)}/run?host=${encodeURIComponent(host)}`), {
    method: 'POST',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `触发失败 (${res.status})`);
  return data;
}

export async function fetchOverrides(): Promise<string> {
  const res = await fetch(apiUrl('api/overrides'));
  if (!res.ok) throw new Error('读取 overrides.yaml 失败');
  const data = await res.json();
  return data.content || '';
}

export async function saveOverrides(content: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(apiUrl('api/overrides'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || '保存失败');
  return data;
}

export async function patchServiceLabel(
  host: string,
  id: string,
  label: string,
): Promise<{ ok: boolean; label: string; message: string }> {
  const res = await fetch(apiUrl(`api/services/${encodeURIComponent(id)}/label?host=${encodeURIComponent(host)}`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || '修改名称失败');
  return data;
}

export async function fetchPreferences(): Promise<UiPreferences> {
  const res = await fetch(apiUrl('api/preferences'));
  if (!res.ok) return {};
  return res.json();
}

export async function patchPreferences(patch: Partial<UiPreferences>): Promise<UiPreferences> {
  const res = await fetch(apiUrl('api/preferences'), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('保存界面偏好失败');
  return res.json();
}

export interface SoftwareOverridePatch {
  name?: string;
  category?: string;
  note?: string;
  hidden?: boolean;
  reset?: boolean;
}

export async function patchSoftwareOverride(
  host: string,
  id: string,
  updates: SoftwareOverridePatch,
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(
    apiUrl(`api/software/${encodeURIComponent(id)}?host=${encodeURIComponent(host)}`),
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || '保存软件信息失败');
  return data;
}

export async function postJobScheduleAction(
  host: string,
  id: string,
  action: 'start' | 'stop',
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(
    apiUrl(`api/jobs/${encodeURIComponent(id)}/${action}?host=${encodeURIComponent(host)}`),
    { method: 'POST' },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || '操作失败');
  return data;
}

export async function saveHostOrder(
  host: string,
  group: 'app' | 'infra' | 'jobs' | 'software',
  ids: string[],
): Promise<{ ok: boolean; order: string[]; message: string }> {
  const res = await fetch(
    apiUrl(`api/order?host=${encodeURIComponent(host)}&group=${encodeURIComponent(group)}`),
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || '保存排序失败');
  return data;
}

export interface ServiceOverridePatch {
  label?: string;
  group?: 'app' | 'infra';
  url?: string;
  cwd?: string;
  warning?: string;
  protected?: boolean;
  hidden?: boolean;
  restart_warn_threshold?: number;
  tags?: string[];
  reset?: boolean;
}

export async function patchServiceOverride(
  host: string,
  id: string,
  updates: ServiceOverridePatch,
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(apiUrl(`api/services/${encodeURIComponent(id)}?host=${encodeURIComponent(host)}`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || '保存服务配置失败');
  return data;
}

export interface JobOverridePatch {
  label?: string;
  description?: string;
  hidden?: boolean;
  reset?: boolean;
}

export async function patchJobOverride(
  host: string,
  id: string,
  updates: JobOverridePatch,
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(apiUrl(`api/jobs/${encodeURIComponent(id)}?host=${encodeURIComponent(host)}`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || '保存定时任务失败');
  return data;
}

const WEEK_ZH: Record<string, string> = {
  Mon: '周一',
  Tue: '周二',
  Wed: '周三',
  Thu: '周四',
  Fri: '周五',
  Sat: '周六',
  Sun: '周日',
};

export function formatScheduleZh(raw?: string | null): string {
  if (!raw) return '定时触发';
  const s = raw.trim();
  const clean = s.replace(/\s+[A-Za-z_]+\/[A-Za-z_]+$/, '').trim();
  // *-*-* HH:MM(:SS)
  const daily = clean.match(/^\*-\*-\*\s+(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (daily) return `每天 ${daily[1].padStart(2, '0')}:${daily[2]}`;
  // Mon *-*-* HH:MM(:SS)
  const weekly = clean.match(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\*-\*-\*\s+(\d{1,2}):(\d{2})(?::\d{2})?$/i);
  if (weekly) {
    const key = weekly[1][0].toUpperCase() + weekly[1].slice(1, 3).toLowerCase();
    return `每${WEEK_ZH[key] || weekly[1]} ${weekly[2].padStart(2, '0')}:${weekly[3]}`;
  }
  // *-*-01 HH:MM(:SS)
  const monthly = clean.match(/^\*-\*-(\d{2})\s+(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (monthly) return `每月 ${Number(monthly[1])} 日 ${monthly[2].padStart(2, '0')}:${monthly[3]}`;
  if (clean.toLowerCase() === 'daily') return '每天 00:00';
  if (clean.toLowerCase() === 'weekly') return '每周一 00:00';
  if (clean.toLowerCase() === 'hourly') return '每小时';
  return s;
}

export function formatLastTriggerZh(raw?: string | null): string {
  if (!raw || raw === 'n/a') return '—';
  const s = raw.trim();
  if (s === '运行中') return s;
  const m = s.match(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/i);
  if (!m) return s;
  const dateStr = `${m[2]}-${m[3]}-${m[4]}`;
  const hm = `${m[5]}:${m[6]}`;
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const yest = new Date(now.getTime() - 86400000);
  const yestStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;
  if (dateStr === todayStr) return `今天 ${hm}`;
  if (dateStr === yestStr) return `昨天 ${hm}`;
  return `${m[3]}-${m[4]} ${hm}`;
}

export function formatCronExprZh(expr?: string | null, ruleTag?: string | null): string {
  if (!expr) return '—';
  const s = expr.trim();
  // For nginx proxy rule rows like "/welove/" keep as-is
  if (s.startsWith('/')) return s;
  const parts = s.split(/\s+/);
  if (parts.length !== 5) return s;
  const [min, hour, dom, mon, dow] = parts;
  if (!/^\d+$/.test(min) || !/^\d+$/.test(hour)) return s;
  const hm = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`;
  if (ruleTag === 'week-first') return `每周首交易日 ${hm}`;
  if (ruleTag === 'month-first') return `每月首交易日 ${hm}`;
  if (dow === '1-5' && dom === '*' && mon === '*') return `工作日 ${hm}`;
  if (dow === '*' && dom === '*' && mon === '*') return `每天 ${hm}`;
  const dowMap: Record<string, string> = { '0': '周日', '1': '周一', '2': '周二', '3': '周三', '4': '周四', '5': '周五', '6': '周六', '7': '周日' };
  if (dow in dowMap && dom === '*' && mon === '*') return `每${dowMap[dow]} ${hm}`;
  return s;
}

export function formatCwd(cwd?: string | null): string {
  if (!cwd) return '—';
  const clean = cwd.replace(/^[!-]+/, '');
  return clean.replace(/^\/home\/[^/]+/, '~');
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  const val = bytes / Math.pow(k, i);
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(decimals)} ${units[i]}`;
}

export function formatRate(bps: number): string {
  if (!bps || bps < 1) return '0 B/s';
  if (bps < 1024) return `${bps.toFixed(0)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
}

export function formatGiB(bytes: number): string {
  return (bytes / (1024 ** 3)).toFixed(1);
}

export function formatUptime(sec?: number): string {
  if (!sec || sec <= 0) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分钟`;
  return `${Math.max(1, m)} 分钟`;
}
