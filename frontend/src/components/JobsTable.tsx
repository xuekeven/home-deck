import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Folder, HelpCircle, Info, Pencil, Play, X } from 'lucide-react';
import { formatCronExprZh, formatCwd, formatLastTriggerZh, formatScheduleZh } from '../api';
import type { JobItem } from '../types';

import { resolveColKeys } from './ServiceTable';

export const JOBS_DEFAULT_COLUMNS = [
  { id: 'name', label: '任务名称', defaultWidth: 260, minWidth: 140 },
  { id: 'type', label: '触发类型', defaultWidth: 120, minWidth: 96 },
  { id: 'schedule', label: '调度规则', defaultWidth: 115, minWidth: 84 },
  { id: 'status', label: '状态', defaultWidth: 86, minWidth: 70 },
  { id: 'last_trigger', label: '上次触发', defaultWidth: 124, minWidth: 96 },
  { id: 'cwd', label: '代码路径', defaultWidth: 240, minWidth: 110 },
  { id: 'actions', label: '操作', defaultWidth: 140, minWidth: 110 },
];

interface Props {
  jobs: JobItem[];
  colOrder?: string[];
  savedWidths?: number[];
  onWidthsChange?: (widths: number[]) => void;
  onRunJob: (job: JobItem) => void;
  onToggleJob?: (job: JobItem, action: 'start' | 'stop') => void;
  busyJobIds?: Record<string, boolean>;
  onEditJob: (job: JobItem) => void;
  onOpenJobLogs: (job: JobItem) => void;
}

const TYPE_STYLE: Record<string, string> = {
  user_timer: 'text-[var(--badge-user-text)] bg-[#10b981]/10 border-[#10b981]/28',
  system_timer: 'text-[var(--badge-systemd-text)] bg-[#a78bfa]/10 border-[#a78bfa]/28',
  crontab: 'text-[var(--badge-cron-text)] bg-[#f59e0b]/10 border-[#f59e0b]/28',
};

const TRIGGER_DOCS = [
  {
    name: 'User Timer',
    badge: 'text-[var(--badge-user-text)] bg-[#10b981]/10 border-[#10b981]/28',
    desc: '用户级 systemd 定时器（~/.config/systemd/user/*.timer）。以当前用户身份运行，手动「执行」无需 sudo 权限。',
  },
  {
    name: 'System Timer',
    badge: 'text-[var(--badge-systemd-text)] bg-[#a78bfa]/10 border-[#a78bfa]/28',
    desc: '系统级 systemd 定时器（/etc/systemd/system/*.timer）。以系统权限运行（如续期 Nginx 证书），手动执行需要 sudo。',
  },
  {
    name: 'Crontab',
    badge: 'text-[var(--badge-cron-text)] bg-[#f59e0b]/10 border-[#f59e0b]/28',
    desc: '传统 cron 定时任务（crontab -l）。按注释块 # BEGIN ... # END 自动合并成一组，点击「展开规则」可查看全部子任务。',
  },
  {
    name: 'Nginx 反代',
    badge: 'text-[var(--badge-docker-text)] bg-[#3b82f6]/10 border-[#3b82f6]/28',
    desc: '在远程节点（如 txserver）上自动解析出的 HTTPS 反向代理规则，仅作展示查阅。',
  },
];

const DEFAULT_WIDTHS = [260, 120, 115, 86, 124, 240, 140];
const MIN_WIDTHS = [140, 96, 84, 70, 96, 110, 110];

const TEXT_BTN_BLUE =
  'h-7 px-1.5 rounded-md bg-transparent border-0 text-xs font-medium inline-flex items-center text-[var(--accent-blue)] hover:bg-[#38bdf8]/12 active:bg-[#38bdf8]/20 transition-colors whitespace-nowrap disabled:opacity-45 disabled:pointer-events-none';
const TEXT_BTN_RED =
  'h-7 px-1.5 rounded-md bg-transparent border-0 text-xs font-medium inline-flex items-center text-[var(--accent-red)] hover:bg-[#f87171]/12 active:bg-[#f87171]/20 transition-colors whitespace-nowrap disabled:opacity-45 disabled:pointer-events-none';

const RULE_LABELS: Record<string, string> = {
  'app.sync.sse_funds': '上交所基金列表',
  'app.sync.sse_details': '上交所基金详情',
  'app.sync.szse_funds': '深交所基金列表',
  'app.sync.szse_details': '深交所基金详情',
  'app.sync.csrc_funds': '证监会基金列表',
  'app.sync.csrc_details': '证监会基金详情',
  'app.sync.csrc_details --nav-only': '证监会基金净值',
};

function sortCronRules(rules: JobItem['rules']) {
  const timeKey = (expr: string) => {
    const parts = expr.trim().split(/\s+/);
    const min = /^\d+$/.test(parts[0] || '') ? parts[0].padStart(2, '0') : '99';
    const hour = /^\d+$/.test(parts[1] || '') ? parts[1].padStart(2, '0') : '99';
    return `${hour}:${min}`;
  };
  return [...rules].sort((a, b) => {
    const ta = timeKey(a.schedule);
    const tb = timeKey(b.schedule);
    if (ta !== tb) return ta.localeCompare(tb);
    return a.command.localeCompare(b.command);
  });
}

function statusMeta(st: string): { label: string; dot: string; text: string } {
  if (st === 'error' || st === 'failed') {
    return { label: '异常', dot: 'bg-[#f87171]', text: 'text-[var(--accent-red)]' };
  }
  if (st === 'stopped' || st === 'inactive') {
    return { label: '停止', dot: 'bg-[#646b78]', text: 'text-[var(--muted)]' };
  }
  return { label: '正常', dot: 'bg-[#22c55e]', text: 'text-[var(--accent-green)]' };
}

export const JobsTable: React.FC<Props> = ({
  jobs,
  colOrder,
  savedWidths,
  onWidthsChange,
  onRunJob,
  onToggleJob,
  busyJobIds = {},
  onEditJob,
  onOpenJobLogs,
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [helpOpen, setHelpOpen] = useState(false);

  const orderedCols = React.useMemo(() => {
    const keys = resolveColKeys(JOBS_DEFAULT_COLUMNS, colOrder);
    return keys.map((k) => JOBS_DEFAULT_COLUMNS.find((c) => c.id === k)!);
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

  const resetWidths = () => {
    setColWidths(defaultWidths);
    onWidthsChangeRef.current?.(defaultWidths);
  };

  const totalWidth = colWidths.reduce((a, b) => a + b, 0);

  const headers: { key: string; label: React.ReactNode }[] = orderedCols.map((c) =>
    c.id === 'type'
      ? {
          key: c.id,
          label: (
            <span className="inline-flex items-center gap-1">
              触发类型
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                title="点击查看各触发类型说明"
                className="text-[var(--muted)] hover:text-[var(--text)] transition"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
            </span>
          ),
        }
      : { key: c.id, label: c.label },
  );

  return (
    <div className="space-y-4">
      {/* Desktop resizable table */}
      <div className="hidden md:block bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-x-auto">
        <table
          className="table-fixed border-collapse w-full"
          style={{ minWidth: `${totalWidth}px` }}
        >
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
                    onDoubleClick={resetWidths}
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
            {jobs.map((job) => {
              const hasRules = job.rules && job.rules.length > 0;
              const isOpen = Boolean(expanded[job.id]);
              const isMulti = job.rules && job.rules.length > 1;
              const scheduleZh = isMulti ? '展开' : formatScheduleZh(job.schedule);
              const lastZh = formatLastTriggerZh(job.last_trigger);
              const st = statusMeta(job.status);
              const shortCwd = formatCwd(job.cwd);

              const cells: Record<string, React.ReactNode> = {
                name: (
                  <td key="name" className="py-3 px-4 overflow-hidden">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[14px] font-semibold text-[var(--text)] truncate" title={job.name}>
                        {job.name}
                      </span>
                      <button
                        onClick={() => onEditJob(job)}
                        title="编辑任务名称与说明"
                        className="w-5 h-5 rounded-md text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] grid place-items-center shrink-0 opacity-65 hover:opacity-100 transition"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    </div>
                    {job.description && (
                      <div className="text-xs text-[var(--muted)] mt-0.5 truncate" title={job.description}>
                        {job.description}
                      </div>
                    )}
                  </td>
                ),
                type: (
                  <td key="type" className="py-3 px-4 overflow-hidden">
                    <span
                      className={`inline-block font-mono-code text-xs font-semibold px-2 py-0.5 rounded-md border whitespace-nowrap ${
                        TYPE_STYLE[job.type] || TYPE_STYLE.crontab
                      }`}
                    >
                      {job.type_label}
                    </span>
                  </td>
                ),
                schedule: (
                  <td key="schedule" className="py-3 px-4 text-xs text-[var(--text-2)] num whitespace-nowrap overflow-hidden text-ellipsis" title={job.schedule}>
                    {isMulti ? (
                      <button
                        type="button"
                        onClick={() => setExpanded((prev) => ({ ...prev, [job.id]: !prev[job.id] }))}
                        className="text-[var(--accent-blue)] hover:underline underline-offset-2 font-medium"
                      >
                        展开
                      </button>
                    ) : (
                      scheduleZh
                    )}
                  </td>
                ),
                status: (
                  <td key="status" className="py-3 px-4 text-xs overflow-hidden">
                    <span className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${st.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                      {st.label}
                    </span>
                  </td>
                ),
                last_trigger: (
                  <td key="last_trigger" className="py-3 px-4 text-xs text-[var(--text-2)] num whitespace-nowrap overflow-hidden text-ellipsis" title={job.last_trigger || undefined}>
                    {lastZh}
                  </td>
                ),
                cwd: (
                  <td key="cwd" className="py-3 px-4 overflow-hidden">
                    <div
                      className="flex items-center gap-1.5 font-mono-code text-xs text-[var(--muted)] min-w-0"
                      title={job.cwd || '暂无路径'}
                    >
                      <Folder className="w-3 h-3 shrink-0 opacity-75" />
                      <span className="truncate">{shortCwd}</span>
                    </div>
                  </td>
                ),
                actions: (
                  <td key="actions" className="py-2.5 px-4">
                    <div className="flex items-center justify-start gap-1 -ml-1.5">
                      <button
                        onClick={() => onOpenJobLogs(job)}
                        className={TEXT_BTN_BLUE}
                      >
                        详情
                      </button>
                      {job.control_target ? (
                        <button
                          onClick={() => onRunJob(job)}
                          className={TEXT_BTN_BLUE}
                        >
                          执行
                        </button>
                      ) : hasRules ? (
                        <button
                          onClick={() => setExpanded((prev) => ({ ...prev, [job.id]: !prev[job.id] }))}
                          className={TEXT_BTN_BLUE}
                        >
                          {isOpen ? '收起' : '展开'}
                        </button>
                      ) : null}
                      {onToggleJob && (
                        <button
                          disabled={Boolean(busyJobIds[job.id])}
                          onClick={() => onToggleJob(job, job.status === 'stopped' || job.status === 'inactive' ? 'start' : 'stop')}
                          className={job.status === 'stopped' || job.status === 'inactive' ? TEXT_BTN_BLUE : TEXT_BTN_RED}
                        >
                          {busyJobIds[job.id]
                            ? '处理中'
                            : job.status === 'stopped' || job.status === 'inactive'
                              ? '启动'
                              : '停止'}
                        </button>
                      )}
                    </div>
                  </td>
                ),
              };

              return (
                <React.Fragment key={job.id}>
                  <tr className="border-b border-[var(--border-soft)] last:border-b-0 hover:bg-white/[0.015]">
                    {orderedCols.map((c) => cells[c.id])}
                  </tr>
                  {hasRules && isOpen && (
                    <tr className="bg-[var(--subrow-bg)] border-b border-[var(--border-soft)]">
                      <td colSpan={orderedCols.length} className="px-4 py-3">
                        <div className="bg-[var(--surface)] border border-[var(--border-soft)] rounded-lg overflow-hidden">
                          <table className="w-full border-collapse text-xs">
                            <thead>
                              <tr className="bg-[var(--table-head)] text-[var(--muted)] border-b border-[var(--border-soft)] text-left">
                                <th className="py-2 px-3 font-semibold w-[160px]">执行时间</th>
                                <th className="py-2 px-3 font-semibold w-[180px]">说明</th>
                                <th className="py-2 px-3 font-semibold">任务模块</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border-soft)]">
                              {sortCronRules(job.rules).map((r, idx) => (
                                <tr key={idx} className="hover:bg-white/[0.015]">
                                  <td
                                    className="py-2 px-3 text-[var(--accent-amber)] font-medium num whitespace-nowrap"
                                    title={`原始表达式：${r.schedule}`}
                                  >
                                    {formatCronExprZh(r.schedule, r.rule_tag)}
                                  </td>
                                  <td className="py-2 px-3 text-[var(--text)] font-medium whitespace-nowrap">
                                    {RULE_LABELS[r.command.trim()] || '—'}
                                  </td>
                                  <td
                                    className="py-2 px-3 font-mono-code text-[var(--text-2)] truncate"
                                    title={r.command}
                                  >
                                    {r.command}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            {jobs.length === 0 && (
              <tr>
                <td colSpan={7} className="py-10 text-center text-[var(--muted)] text-sm">
                  未发现任何定时任务
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <div className="md:hidden space-y-2.5">
        {jobs.map((job) => {
          const hasRules = job.rules && job.rules.length > 0;
          const isOpen = Boolean(expanded[job.id]);
          const isMulti = job.rules && job.rules.length > 1;
          const scheduleZh = isMulti ? '展开' : formatScheduleZh(job.schedule);
          const lastZh = formatLastTriggerZh(job.last_trigger);
          const st = statusMeta(job.status);
          const shortCwd = formatCwd(job.cwd);

          return (
            <article key={job.id} className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[14px] font-semibold text-[var(--text)] truncate">{job.name}</span>
                    <button
                      onClick={() => onEditJob(job)}
                      title="编辑任务名称与说明"
                      className="w-5 h-5 rounded-md text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] grid place-items-center shrink-0"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  </div>
                  {job.description && <div className="text-xs text-[var(--muted)] mt-0.5">{job.description}</div>}
                </div>
                <span className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${st.text}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                  {st.label}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-[var(--muted)]">触发类型：</span>
                  <span
                    className={`inline-block font-mono-code text-xs font-semibold px-1.5 py-0.5 rounded border ${
                      TYPE_STYLE[job.type] || TYPE_STYLE.crontab
                    }`}
                  >
                    {job.type_label}
                  </span>
                </div>
                <div className="num">
                  <span className="text-[var(--muted)]">调度规则：</span>
                  {isMulti ? (
                    <button
                      type="button"
                      onClick={() => setExpanded((prev) => ({ ...prev, [job.id]: !prev[job.id] }))}
                      className="text-[var(--accent-blue)] font-medium underline underline-offset-2"
                    >
                      展开
                    </button>
                  ) : (
                    <span className="text-[var(--text-2)]">{scheduleZh}</span>
                  )}
                </div>
                <div className="num col-span-2">
                  <span className="text-[var(--muted)]">上次触发：</span>
                  <span className="text-[var(--text-2)]">{lastZh}</span>
                </div>
                <div className="col-span-2 flex items-center gap-1.5 font-mono-code text-xs text-[var(--muted)] min-w-0">
                  <Folder className="w-3 h-3 shrink-0 opacity-75" />
                  <span className="truncate">{shortCwd}</span>
                </div>
              </div>

              <div className="grid grid-flow-col auto-cols-fr gap-1.5 pt-0.5">
                <button
                  onClick={() => onOpenJobLogs(job)}
                  className="h-[32px] rounded-lg border border-[var(--border)] bg-[var(--btn-bg)] text-[var(--text-2)] text-xs font-medium inline-flex items-center justify-center gap-1"
                >
                  <Info className="w-3 h-3" />
                  详情
                </button>
                {job.control_target ? (
                  <button
                    onClick={() => onRunJob(job)}
                    className="h-[32px] rounded-lg border border-[var(--border)] bg-[var(--btn-bg)] text-[var(--text-2)] text-xs font-medium inline-flex items-center justify-center gap-1"
                  >
                    <Play className="w-3 h-3" />
                    执行
                  </button>
                ) : hasRules ? (
                  <button
                    onClick={() => setExpanded((prev) => ({ ...prev, [job.id]: !prev[job.id] }))}
                    className="h-[32px] rounded-lg border border-[var(--border)] bg-[var(--btn-bg)] text-[var(--text-2)] text-xs font-medium inline-flex items-center justify-center gap-1"
                  >
                    {isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                    {isOpen ? '收起' : '展开'}
                  </button>
                ) : null}
                {onToggleJob && (
                  <button
                    disabled={Boolean(busyJobIds[job.id])}
                    onClick={() => onToggleJob(job, job.status === 'stopped' || job.status === 'inactive' ? 'start' : 'stop')}
                    className={`h-[32px] rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1 disabled:opacity-50 ${
                      job.status === 'stopped' || job.status === 'inactive'
                        ? 'border-[#22c55e]/40 bg-[#22c55e]/12 text-[var(--accent-green)]'
                        : 'border-[#f87171]/35 bg-[#f87171]/10 text-[var(--accent-red)]'
                    }`}
                  >
                    {busyJobIds[job.id]
                      ? '处理中'
                      : job.status === 'stopped' || job.status === 'inactive'
                        ? '启动'
                        : '停止'}
                  </button>
                )}
              </div>

              {hasRules && isOpen && (
                <div className="pt-2 border-t border-[var(--border-soft)] space-y-1.5">
                  {sortCronRules(job.rules).map((r, idx) => (
                    <div
                      key={idx}
                      className="text-xs bg-[var(--subrow-bg)] border border-[var(--border-soft)] rounded-lg px-2.5 py-2 flex flex-col gap-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--accent-amber)] font-medium num">
                          {formatCronExprZh(r.schedule, r.rule_tag)}
                        </span>
                        {RULE_LABELS[r.command.trim()] && (
                          <span className="text-[var(--text)] font-medium">
                            {RULE_LABELS[r.command.trim()]}
                          </span>
                        )}
                      </div>
                      <span className="font-mono-code text-xs text-[var(--text-2)] break-all">{r.command}</span>
                    </div>
                  ))}
                </div>
              )}
            </article>
          );
        })}
        {jobs.length === 0 && (
          <div className="py-10 text-center text-[var(--muted)] text-sm bg-[var(--surface)] border border-[var(--border)] rounded-xl">
            未发现任何定时任务
          </div>
        )}
      </div>

      {/* Trigger type help modal */}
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
              <h3 className="text-[15px] font-semibold text-[var(--text)]">触发类型说明</h3>
              <button
                onClick={() => setHelpOpen(false)}
                className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] grid place-items-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-2.5">
              {TRIGGER_DOCS.map((doc) => (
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
    </div>
  );
};
