import React from 'react';
import { Folder, Info, Pencil, Play, RotateCw, Square } from 'lucide-react';
import { formatBytes, formatCwd } from '../api';
import type { ServiceItem } from '../types';

interface Props {
  svc: ServiceItem;
  busy: boolean;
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

export const ServiceCard: React.FC<Props> = ({ svc, busy, onAction, onEdit, onOpenDrawer }) => {
  const isStopped = svc.status === 'stopped';
  const isErrored = svc.status === 'errored';
  const hasWeb = Boolean(svc.url);

  const metaParts: string[] = [];
  if (svc.port_label) metaParts.push(svc.port_label);
  if (svc.route) metaParts.push(svc.route);
  if (svc.memory_bytes > 0) metaParts.push(formatBytes(svc.memory_bytes, 0));

  const shortCwd = formatCwd(svc.cwd);

  return (
    <article
      className={[
        'group rounded-xl border px-3.5 py-3.5 flex flex-col justify-between gap-2.5 min-h-[146px] transition-colors',
        isStopped
          ? 'bg-[var(--surface-stopped)] border-dashed border-[var(--border-dashed)]'
          : isErrored
            ? 'bg-[var(--surface)] border-[#f87171]/45 hover:bg-[var(--surface-hover)]'
            : 'bg-[var(--surface)] border-[var(--border)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)]',
      ].join(' ')}
    >
      {/* Top row: Title + Pencil edit + Status & Source badges */}
      <div className="flex items-center justify-between gap-2 min-h-[24px]">
        <div className="flex items-center gap-1 min-w-0">
          {!isStopped && hasWeb ? (
            <a
              href={svc.url || '#'}
              target="_blank"
              rel="noopener noreferrer"
              className="text-left text-[14px] font-semibold tracking-tight text-[var(--text)] hover:text-[var(--accent-blue)] hover:underline underline-offset-2 truncate transition-colors"
              title={`访问 ${svc.url}`}
            >
              {svc.label}
            </a>
          ) : (
            <span
              className="text-left text-[14px] font-semibold tracking-tight text-[var(--text)] truncate"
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

        <div className="flex items-center gap-1.5 shrink-0">
          {isStopped ? (
            <span className="inline-flex items-center gap-1 text-xs text-[var(--muted)] whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-[#646b78]" />
              未启动
            </span>
          ) : isErrored ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-red)] whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-[#f87171]" />
              异常
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs text-[var(--accent-green)] font-medium whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e]" />
              {svc.state_text}
            </span>
          )}
          <span
            title={
              svc.source === 'systemd'
                ? '系统级 systemd 服务（需 sudo）'
                : svc.source === 'systemd_user'
                  ? '用户级 systemd 服务（无需 sudo）'
                  : undefined
            }
            className={`font-mono-code text-xs font-semibold px-1.5 py-0.5 rounded-md border whitespace-nowrap ${
              SRC_STYLE[svc.source] || SRC_STYLE.unstarted_pm2
            }`}
          >
            {svc.source_label}
          </span>
        </div>
      </div>

      {/* Middle rows: Port/route/mem + Code working directory */}
      <div className="space-y-1">
        <div className="font-mono-code text-xs text-[var(--text-2)] truncate num" title={metaParts.join(' · ')}>
          {metaParts.length > 0 ? metaParts.join(' · ') : svc.description || svc.id}
        </div>
        <div
          className="flex items-center gap-1.5 font-mono-code text-xs text-[var(--muted)] truncate"
          title={svc.cwd || '无工作目录'}
        >
          <Folder className="w-3 h-3 shrink-0 opacity-75" />
          <span className="truncate">{shortCwd}</span>
        </div>
        {svc.tags && svc.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {svc.tags.map((tag) => (
              <span
                key={tag}
                className="px-1.5 py-0.5 rounded-md text-xs font-medium bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-2)]"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Bottom row: Action buttons */}
      <div className="grid grid-flow-col auto-cols-fr gap-1.5 pt-0.5">
        {isStopped ? (
          <>
            <button
              onClick={() => onOpenDrawer(svc)}
              className="h-[30px] rounded-lg border border-[var(--border)] bg-[var(--btn-bg)] hover:bg-[var(--btn-hover)] hover:border-[var(--border-strong)] text-[var(--text-2)] hover:text-[var(--text)] text-xs font-medium inline-flex items-center justify-center gap-1 transition"
            >
              <Info className="w-3 h-3" />
              详情
            </button>
            <button
              disabled={busy}
              onClick={() => onAction(svc, 'start')}
              className="col-span-2 h-[30px] rounded-lg border border-[#22c55e] bg-[#1ea853] hover:bg-[#25ba5e] disabled:opacity-50 text-[#07130b] text-xs font-bold inline-flex items-center justify-center gap-1 transition"
            >
              <Play className="w-3 h-3 fill-current" />
              {busy ? '启动中...' : '启动'}
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => onOpenDrawer(svc)}
              className="h-[30px] rounded-lg border border-[var(--border)] bg-[var(--btn-bg)] hover:bg-[var(--btn-hover)] hover:border-[var(--border-strong)] text-[var(--text-2)] hover:text-[var(--text)] text-xs font-medium inline-flex items-center justify-center gap-1 transition whitespace-nowrap"
            >
              <Info className="w-3 h-3" />
              详情
            </button>
            <button
              disabled={busy}
              onClick={() => onAction(svc, 'restart')}
              className="h-[30px] rounded-lg border border-[var(--border)] bg-[var(--btn-bg)] hover:bg-[var(--btn-hover)] hover:border-[var(--border-strong)] disabled:opacity-50 text-[var(--text-2)] hover:text-[var(--text)] text-xs font-medium inline-flex items-center justify-center gap-1 transition whitespace-nowrap"
            >
              <RotateCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} />
              重启
            </button>
            {svc.allow_stop && (
              <button
                disabled={busy}
                onClick={() => onAction(svc, 'stop')}
                className="h-[30px] rounded-lg border border-[var(--border)] bg-[var(--btn-bg)] hover:bg-[#f87171]/12 hover:border-[#f87171]/35 disabled:opacity-50 text-[var(--text-2)] hover:text-[var(--accent-red)] text-xs font-medium inline-flex items-center justify-center gap-1 transition whitespace-nowrap"
              >
                <Square className="w-2.5 h-2.5" />
                停止
              </button>
            )}
          </>
        )}
      </div>
    </article>
  );
};
