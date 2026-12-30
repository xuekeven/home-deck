import React, { useEffect, useRef, useState } from 'react';
import { Folder, HelpCircle, Lock, Pencil, X } from 'lucide-react';
import { formatBytes, formatCwd } from '../api';
import type { ServiceItem } from '../types';
import { ServiceCard } from './ServiceCard';

export const SERVICE_DEFAULT_COLUMNS = [
  { id: 'name', label: '服务名称', defaultWidth: 190, minWidth: 130 },
  { id: 'status', label: '状态', defaultWidth: 86, minWidth: 72 },
  { id: 'source', label: '来源', defaultWidth: 94, minWidth: 76 },
  { id: 'tags', label: '标签', defaultWidth: 132, minWidth: 76 },
  { id: 'port', label: '端口', defaultWidth: 92, minWidth: 64 },
  { id: 'route', label: '反代', defaultWidth: 132, minWidth: 80 },
  { id: 'memory', label: '内存', defaultWidth: 86, minWidth: 68 },
  { id: 'cwd', label: '代码路径', defaultWidth: 236, minWidth: 120 },
  { id: 'actions', label: '操作', defaultWidth: 140, minWidth: 110 },
];

export function resolveColKeys(defaults: Array<{ id: string }>, order?: string[]): string[] {
  const valid = new Set(defaults.map((c) => c.id));
  const out: string[] = [];
  if (order) {
    for (const k of order) {
      if (valid.has(k) && !out.includes(k)) out.push(k);
    }
  }
  for (const c of defaults) {
    if (!out.includes(c.id)) out.push(c.id);
  }
  return out;
}

interface Props {
  variant: 'app' | 'infra';
  items: ServiceItem[];
  busyIds: Record<string, boolean>;
  colOrder?: string[];
  savedWidths?: number[];
  onWidthsChange?: (widths: number[]) => void;
  onAction: (svc: ServiceItem, action: 'start' | 'stop' | 'restart') => void;
  onEdit: (svc: ServiceItem) => void;
  onOpenDrawer: (svc: ServiceItem) => void;
}

const SRC_STYLE: Record<string, string> = {
  pm2: 'text-[var(--badge-pm2-text)] bg-[#38bdf8]/10 border-[#38bdf8]/25',
  docker: 'text-[var(--badge-docker-text)] bg-[#3b82f6]/10 border-[#3b82f6]/28',
  systemd: 'text-[var(--badge-systemd-text)] bg-[#a78bfa]/10 border-[#a78bfa]/28',
  systemd_user: 'text-[var(--badge-user-text)] bg-[#10b981]/10 border-[#10b981]/28',
  unstarted_pm2: 'text-[var(--muted)] bg-[var(--surface-2)] border-[var(--border)]',
  unstarted_compose: 'text-[var(--muted)] bg-[var(--surface-2)] border-[var(--border)]',
};

const SOURCE_DOCS = [
  {
    name: 'PM2',
    badge: SRC_STYLE.pm2,
    desc: 'PM2 进程管理器托管的 Node / Python 服务（如业务 API 与 Web 应用），支持直接启停、重启及实时日志查看。',
  },
  {
    name: 'Docker',
    badge: SRC_STYLE.docker,
    desc: 'Docker 容器服务（含 Compose 编排），端口映射与运行状态自动从 Docker Engine 读取。',
  },
  {
    name: 'systemd',
    badge: SRC_STYLE.systemd,
    desc: '系统级服务（/etc/systemd/system/），通常开机自启，手动启停或重启需要 sudo 权限。',
  },
  {
    name: 'user',
    badge: SRC_STYLE.systemd_user,
    desc: '用户级 systemd 服务（~/.config/systemd/user/），以当前用户身份运行，启停无需 sudo。',
  },
  {
    name: '未部署',
    badge: SRC_STYLE.unstarted_pm2,
    desc: '仅检测到本地项目目录中的 PM2 / Compose 配置文件，当前尚未启动；点击「启动」即可拉起运行。',
  },
];

const DEFAULT_WIDTHS = [190, 86, 94, 132, 92, 132, 86, 236, 140];
const MIN_WIDTHS = [130, 72, 76, 76, 64, 80, 68, 120, 110];

const TEXT_BTN_BASE =
  'h-7 px-1.5 rounded-md bg-transparent border-0 text-xs font-medium inline-flex items-center transition-colors whitespace-nowrap disabled:opacity-45 disabled:pointer-events-none';
const TEXT_BTN_DEFAULT = `${TEXT_BTN_BASE} text-[var(--accent-blue)] hover:bg-[#38bdf8]/12 active:bg-[#38bdf8]/20`;
const TEXT_BTN_DANGER = `${TEXT_BTN_BASE} text-[var(--accent-red)] hover:bg-[#f87171]/12 active:bg-[#f87171]/20`;
const TEXT_BTN_PRIMARY = `${TEXT_BTN_BASE} text-[var(--accent-blue)] hover:bg-[#38bdf8]/12 active:bg-[#38bdf8]/20 font-semibold`;
const TEXT_BTN_WARN = `${TEXT_BTN_BASE} text-[var(--accent-blue)] hover:bg-[#38bdf8]/12 active:bg-[#38bdf8]/20`;

function formatPortCell(svc: ServiceItem): string {
  if (svc.port_label && svc.port_label.startsWith('端口')) {
    return svc.port_label.replace(/^端口\s*/, '').trim() || '—';
  }
  if (svc.ports && svc.ports.length > 0) {
    return svc.ports.join(', ');
  }
  return '—';
}

export const ServiceTable: React.FC<Props> = ({
  variant,
  items,
  busyIds,
  colOrder,
  savedWidths,
  onWidthsChange,
  onAction,
  onEdit,
  onOpenDrawer,
}) => {
  const isInfra = variant === 'infra';
  const orderedCols = React.useMemo(() => {
    const keys = resolveColKeys(SERVICE_DEFAULT_COLUMNS, colOrder);
    return keys.map((k) => SERVICE_DEFAULT_COLUMNS.find((c) => c.id === k)!);
  }, [colOrder]);
  const defaultWidths = React.useMemo(() => orderedCols.map((c) => c.defaultWidth), [orderedCols]);
  const minWidths = React.useMemo(() => orderedCols.map((c) => c.minWidth), [orderedCols]);

  const isValidWidths = (arr: unknown): arr is number[] =>
    Array.isArray(arr) && arr.length === defaultWidths.length && arr.every((n) => typeof n === 'number' && n > 40);

  const [colWidths, setColWidths] = useState<number[]>(() =>
    isValidWidths(savedWidths) ? savedWidths : defaultWidths,
  );
  const colWidthsRef = useRef<number[]>(colWidths);
  colWidthsRef.current = colWidths;
  const onWidthsChangeRef = useRef(onWidthsChange);
  onWidthsChangeRef.current = onWidthsChange;

  const dragRef = useRef<{ col: number; startX: number; startW: number } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    if (!dragRef.current && isValidWidths(savedWidths)) {
      setColWidths(savedWidths);
    }
  }, [savedWidths]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const nextW = Math.max(minWidths[d.col], d.startW + (e.clientX - d.startX));
      setColWidths((prev) => {
        const copy = [...prev];
        copy[d.col] = nextW;
        return copy;
      });
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      onWidthsChangeRef.current?.(colWidthsRef.current);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [minWidths]);

  const startResize = (col: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = { col, startX: e.clientX, startW: colWidths[col] };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const headers: { key: string; label: React.ReactNode }[] = orderedCols.map((c) =>
    c.id === 'source'
      ? {
          key: c.id,
          label: (
            <span className="inline-flex items-center gap-1">
              来源
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                title="点击查看各来源说明"
                className="text-[var(--muted)] hover:text-[var(--text)] transition"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
            </span>
          ),
        }
      : { key: c.id, label: c.label },
  );

  const totalWidth = colWidths.reduce((a, b) => a + b, 0);

  return (
    <>
      {/* Desktop Table */}
      <div className="hidden md:block bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-x-auto">
        <table className="table-fixed border-collapse w-full" style={{ minWidth: `${totalWidth}px` }}>
          <colgroup>
            {colWidths.map((w, i) => (
              <col key={i} style={{ width: `${w}px` }} />
            ))}
          </colgroup>
          <thead>
            <tr className="bg-[var(--table-head)] text-left text-xs text-[var(--muted)] border-b border-[var(--border-soft)]">
              {headers.map((h, i) => (
                <th key={h.key} className="relative py-3 px-4 font-semibold text-left select-none whitespace-nowrap">
                  {h.label}
                  <div
                    onMouseDown={(e) => startResize(i, e)}
                    onDoubleClick={() => {
                      setColWidths(defaultWidths);
                      onWidthsChangeRef.current?.(defaultWidths);
                    }}
                    title="拖动调整列宽（双击恢复默认）"
                    className="group absolute top-0 right-0 bottom-0 w-2 cursor-col-resize flex items-center justify-center"
                  >
                    <span className="w-px h-4 bg-transparent group-hover:bg-[#38bdf8] transition-colors" />
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((svc) => {
              const isStopped = svc.status === 'stopped';
              const isErrored = svc.status === 'errored';
              const busy = Boolean(busyIds[svc.id]);
              const portText = formatPortCell(svc);

              const cells: Record<string, React.ReactNode> = {
                name: (
                  <td key="name" className="py-2.5 px-4 overflow-hidden">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {!isStopped && svc.url ? (
                        <a
                          href={svc.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-left text-[14px] font-semibold text-[var(--accent-blue)] hover:bg-[#38bdf8]/12 active:bg-[#38bdf8]/20 rounded-md px-1.5 py-0.5 -ml-1.5 truncate transition-colors"
                          title={`访问 ${svc.url}`}
                        >
                          {svc.label}
                        </a>
                      ) : (
                        <span
                          className="text-left text-[14px] font-semibold text-[var(--text)] truncate"
                          title={svc.name}
                        >
                          {svc.label}
                        </span>
                      )}
                      <button
                        onClick={() => onEdit(svc)}
                        title="编辑服务配置"
                        className="w-5 h-5 rounded-md text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] grid place-items-center shrink-0 opacity-65 hover:opacity-100 transition"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    </div>
                  </td>
                ),
                status: (
                  <td key="status" className="py-2.5 px-4 text-xs overflow-hidden">
                    {isStopped ? (
                      <span className="inline-flex items-center gap-1.5 text-[var(--muted)] whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#646b78]" />
                        未启动
                      </span>
                    ) : isErrored ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--accent-red)] whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#f87171]" />
                        异常
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--accent-green)] whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e]" />
                        {svc.state_text}
                      </span>
                    )}
                  </td>
                ),
                source: (
                  <td key="source" className="py-2.5 px-4 overflow-hidden">
                    <span
                      title={
                        svc.source === 'systemd'
                          ? '系统级 systemd 服务（需 sudo）'
                          : svc.source === 'systemd_user'
                            ? '用户级 systemd 服务（无需 sudo）'
                            : undefined
                      }
                      className={`inline-block font-mono-code text-xs font-semibold px-1.5 py-0.5 rounded-md border whitespace-nowrap ${
                        SRC_STYLE[svc.source] || SRC_STYLE.unstarted_pm2
                      }`}
                    >
                      {svc.source_label}
                    </span>
                  </td>
                ),
                tags: (
                  <td key="tags" className="py-2.5 px-4 overflow-hidden">
                    {svc.tags && svc.tags.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {svc.tags.map((tag) => (
                          <span
                            key={tag}
                            className="px-1.5 py-0.5 rounded-md text-xs font-medium bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-2)] whitespace-nowrap"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-[var(--muted)]">—</span>
                    )}
                  </td>
                ),
                port: (
                  <td
                    key="port"
                    className="py-2.5 px-4 font-mono-code text-xs text-[var(--text-2)] truncate num"
                    title={portText !== '—' ? portText : undefined}
                  >
                    {portText}
                  </td>
                ),
                route: (
                  <td
                    key="route"
                    className="py-2.5 px-4 font-mono-code text-xs text-[var(--text-2)] truncate"
                    title={svc.route || undefined}
                  >
                    {svc.route || '—'}
                  </td>
                ),
                memory: (
                  <td key="memory" className="py-2.5 px-4 font-mono-code text-xs text-[var(--text-2)] truncate num">
                    {svc.memory_bytes > 0 ? formatBytes(svc.memory_bytes, 0) : '—'}
                  </td>
                ),
                cwd: (
                  <td key="cwd" className="py-2.5 px-4 overflow-hidden">
                    <div
                      className="flex items-center gap-1.5 font-mono-code text-xs text-[var(--muted)] min-w-0"
                      title={svc.cwd || '无工作目录'}
                    >
                      <Folder className="w-3 h-3 shrink-0 opacity-75" />
                      <span className="truncate">{formatCwd(svc.cwd)}</span>
                    </div>
                  </td>
                ),
                actions: (
                  <td key="actions" className="py-2.5 px-4">
                    <div className="flex items-center justify-start gap-1 -ml-1.5">
                      {isStopped ? (
                        <>
                          <button
                            onClick={() => onOpenDrawer(svc)}
                            className={TEXT_BTN_DEFAULT}
                          >
                            详情
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => onAction(svc, 'start')}
                            className={TEXT_BTN_PRIMARY}
                          >
                            {busy ? '启动中' : '启动'}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => onOpenDrawer(svc)}
                            className={TEXT_BTN_DEFAULT}
                          >
                            详情
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => onAction(svc, 'restart')}
                            className={TEXT_BTN_DEFAULT}
                          >
                            {busy ? '重启中' : '重启'}
                          </button>
                          {svc.allow_stop && (
                            <button
                              disabled={busy}
                              onClick={() => onAction(svc, 'stop')}
                              className={TEXT_BTN_DANGER}
                            >
                              停止
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                ),
              };

              return (
                <tr key={svc.id} className="border-b border-[var(--border-soft)] last:border-b-0 hover:bg-white/[0.015]">
                  {orderedCols.map((c) => cells[c.id])}
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={headers.length} className="py-10 text-center text-sm text-[var(--muted)]">
                  没有匹配的服务
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards */}
      <div className="md:hidden space-y-2.5">
        {items.map((svc) =>
          isInfra ? (
            <div
              key={svc.id}
              className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3.5 py-3 flex items-center justify-between gap-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    onClick={() => onOpenDrawer(svc)}
                    className="flex items-center gap-1.5 text-[14px] font-semibold text-[var(--text)] truncate"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        svc.status === 'running' ? 'bg-[#22c55e]' : 'bg-[#646b78]'
                      }`}
                    />
                    <span className="truncate">{svc.label}</span>
                  </button>
                  <button
                    onClick={() => onEdit(svc)}
                    title="编辑服务配置"
                    className="w-5 h-5 rounded text-[var(--muted)] grid place-items-center shrink-0"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                </div>
                <div className="font-mono-code text-xs text-[var(--muted)] truncate num mt-0.5">
                  {[svc.port_label || svc.state_text, svc.source_label].filter(Boolean).join(' · ')}
                </div>
                {svc.tags && svc.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {svc.tags.map((tag) => (
                      <span
                        key={tag}
                        className="px-1.5 py-0.5 rounded text-xs font-medium bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-2)]"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <button
                onClick={() => onAction(svc, svc.status === 'running' ? 'stop' : 'start')}
                className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)] grid place-items-center shrink-0"
              >
                <Lock className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <ServiceCard
              key={svc.id}
              svc={svc}
              busy={Boolean(busyIds[svc.id])}
              onAction={onAction}
              onEdit={onEdit}
              onOpenDrawer={onOpenDrawer}
            />
          ),
        )}
        {items.length === 0 && (
          <div className="py-10 text-center text-sm text-[var(--muted)] bg-[var(--surface)] border border-dashed border-[var(--border)] rounded-xl">
            没有匹配的服务
          </div>
        )}
      </div>

      {/* Source help modal */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[3px] flex items-center justify-center p-4"
          onClick={() => setHelpOpen(false)}
        >
          <div
            className="w-[min(520px,96vw)] bg-[var(--surface)] border border-[var(--border-strong)] rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[var(--text)]">来源说明</h3>
              <button
                onClick={() => setHelpOpen(false)}
                className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] grid place-items-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-2.5 max-h-[70vh] overflow-y-auto overscroll-contain">
              {SOURCE_DOCS.map((doc) => (
                <div
                  key={doc.name}
                  className="bg-[var(--subrow-bg)] border border-[var(--border-soft)] rounded-xl px-3.5 py-2.5"
                >
                  <span className={`inline-block font-mono-code text-xs font-semibold px-2 py-0.5 rounded-md border mb-1 ${doc.badge}`}>
                    {doc.name}
                  </span>
                  <p className="text-xs text-[var(--text-2)] leading-relaxed">{doc.desc}</p>
                </div>
              ))}
            </div>
            <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--surface-2)] flex justify-end">
              <button
                onClick={() => setHelpOpen(false)}
                className="h-8 px-4 rounded-lg border border-[var(--border-strong)] bg-[var(--btn-bg)] text-[var(--text)] text-xs font-medium"
              >
                知道了
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
