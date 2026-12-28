import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Play, RotateCw, Square, X } from 'lucide-react';
import { apiUrl, formatBytes, formatUptime } from '../api';
import type { JobItem, ServiceItem } from '../types';

export type DrawerTarget =
  | { kind: 'service'; item: ServiceItem }
  | { kind: 'job'; item: JobItem };

interface Props {
  host: string;
  target: DrawerTarget | null;
  onClose: () => void;
  onServiceAction: (svc: ServiceItem, action: 'start' | 'stop' | 'restart') => void;
  onRunJob: (job: JobItem) => void;
}

export const DetailDrawer: React.FC<Props> = ({ host, target, onClose, onServiceAction, onRunJob }) => {
  const [stream, setStream] = useState<'stdout' | 'stderr'>('stdout');
  const [lines, setLines] = useState<string[]>([]);
  const [connected, setConnected] = useState(false);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!target) return;
    setLines([]);
    setConnected(false);

    const url = apiUrl(
      `api/logs/stream?host=${encodeURIComponent(host)}&kind=${target.kind}&id=${encodeURIComponent(target.item.id)}&stream=${stream}&lines=120`,
    );
    const es = new EventSource(url);
    es.onopen = () => setConnected(true);
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data);
        if (typeof parsed.line === 'string') {
          setLines((prev) => {
            const next = [...prev, parsed.line];
            return next.length > 400 ? next.slice(next.length - 400) : next;
          });
        }
      } catch {
        // ignore bad chunk
      }
    };
    es.onerror = () => {
      setConnected(false);
    };
    return () => {
      es.close();
    };
  }, [host, target, stream]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [lines]);

  if (!target) return null;

  const isSvc = target.kind === 'service';
  const svc = isSvc ? target.item : null;
  const job = !isSvc ? target.item : null;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-[var(--backdrop)] backdrop-blur-[2px]" onClick={onClose} />
      <aside className="fixed top-0 right-0 bottom-0 z-50 w-[min(520px,96vw)] bg-[var(--drawer-bg)] border-l border-[var(--border-strong)] shadow-2xl flex flex-col">
        <div className="px-5 pt-4 pb-3.5 border-b border-[var(--border)] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[18px] font-bold tracking-tight text-[var(--text)] truncate">
              {svc ? svc.label : job?.name}
            </h2>
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              {svc ? (
                <>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                      svc.status === 'running'
                        ? 'text-[var(--accent-green)]'
                        : svc.status === 'errored'
                          ? 'text-[var(--accent-red)]'
                          : 'text-[var(--muted)]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        svc.status === 'running'
                          ? 'bg-[#22c55e]'
                          : svc.status === 'errored'
                            ? 'bg-[#f87171]'
                            : 'bg-[#646b78]'
                      }`}
                    />
                    {svc.state_text}
                  </span>
                  {svc.restarts > 0 && (
                    <span className="text-xs font-medium text-[var(--muted)] bg-[var(--surface-2)] border border-[var(--border)] px-2 py-0.5 rounded-full num">
                      历史重启 {svc.restarts} 次
                    </span>
                  )}
                </>
              ) : (
                <span className="text-xs text-[var(--muted)]">{job?.type_label}</span>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] hover:text-[var(--text)] grid place-items-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4 flex-1 overflow-y-auto overscroll-contain">
          {/* Quick Actions */}
          <div className="shrink-0 flex items-center gap-2 flex-wrap">
            {svc ? (
              svc.status === 'stopped' ? (
                <button
                  onClick={() => onServiceAction(svc, 'start')}
                  className="h-9 px-3.5 rounded-lg border border-[#22c55e] bg-[#1ea853] hover:bg-[#25ba5e] text-[#07130b] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  启动服务
                </button>
              ) : (
                <>
                  {svc.url && (
                    <a
                      href={svc.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-9 px-3.5 rounded-lg border border-[var(--border)] bg-[var(--btn-bg)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      打开地址
                    </a>
                  )}
                  <button
                    onClick={() => onServiceAction(svc, 'restart')}
                    className="h-9 px-3.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text)] text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    重启服务
                  </button>
                  {svc.allow_stop && (
                    <button
                      onClick={() => onServiceAction(svc, 'stop')}
                      className="h-9 px-3.5 rounded-lg border border-[#f87171]/30 bg-[#f87171]/10 hover:bg-[#f87171]/18 text-[var(--accent-red)] text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <Square className="w-3 h-3" />
                      停止服务
                    </button>
                  )}
                </>
              )
            ) : (
              job?.control_target && (
                <button
                  onClick={() => onRunJob(job)}
                  className="h-9 px-3.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text)] text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" />
                  立即执行
                </button>
              )
            )}
          </div>

          {/* Metadata grid */}
          {svc ? (
            <div className="shrink-0 grid grid-cols-2 gap-px bg-[var(--border)] border border-[var(--border)] rounded-xl overflow-hidden">
              <div className="bg-[var(--surface)] px-3 py-2.5">
                <div className="text-xs text-[var(--muted)]">管理方式</div>
                <div className="font-mono-code text-xs text-[var(--text)] mt-0.5 truncate">
                  {svc.source_label}
                  {svc.pm_id != null ? ` (id: ${svc.pm_id})` : ''}
                </div>
              </div>
              <div className="bg-[var(--surface)] px-3 py-2.5">
                <div className="text-xs text-[var(--muted)]">监听端口</div>
                <div className="font-mono-code text-xs text-[var(--text)] mt-0.5 num">{svc.port_label || '—'}</div>
              </div>
              <div className="bg-[var(--surface)] px-3 py-2.5">
                <div className="text-xs text-[var(--muted)]">反代路径</div>
                <div className="font-mono-code text-xs text-[var(--text)] mt-0.5 truncate">{svc.route || '—'}</div>
              </div>
              <div className="bg-[var(--surface)] px-3 py-2.5">
                <div className="text-xs text-[var(--muted)]">当前内存</div>
                <div className="font-mono-code text-xs text-[var(--text)] mt-0.5 num">
                  {svc.memory_bytes > 0 ? formatBytes(svc.memory_bytes) : '—'}
                </div>
              </div>
              <div className="bg-[var(--surface)] px-3 py-2.5">
                <div className="text-xs text-[var(--muted)]">运行时长</div>
                <div className="font-mono-code text-xs text-[var(--text)] mt-0.5 truncate">
                  {svc.uptime_text || formatUptime(svc.uptime_sec)}
                </div>
              </div>
              <div className="bg-[var(--surface)] px-3 py-2.5">
                <div className="text-xs text-[var(--muted)]">原始标识</div>
                <div className="font-mono-code text-xs text-[var(--text)] mt-0.5 truncate" title={svc.id}>
                  {svc.id}
                </div>
              </div>
            </div>
          ) : (
            <div className="shrink-0 grid grid-cols-2 gap-px bg-[var(--border)] border border-[var(--border)] rounded-xl overflow-hidden">
              <div className="bg-[var(--surface)] px-3 py-2.5">
                <div className="text-xs text-[var(--muted)]">调度规则</div>
                <div className="font-mono-code text-xs text-[var(--text)] mt-0.5">{job?.schedule}</div>
              </div>
              <div className="bg-[var(--surface)] px-3 py-2.5">
                <div className="text-xs text-[var(--muted)]">下次执行</div>
                <div className="font-mono-code text-xs text-[var(--text)] mt-0.5 truncate">
                  {job?.next_trigger || '—'}
                </div>
              </div>
            </div>
          )}

          {/* Nginx reverse proxy rules */}
          {svc?.proxy_rules && svc.proxy_rules.length > 0 && (
            <div className="shrink-0 bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden">
              <div className="px-3 py-2 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text)]">反代规则</span>
                <span className="font-mono-code text-xs text-[var(--muted)] num">{svc.proxy_rules.length} 条</span>
              </div>
              <div className="divide-y divide-[var(--border-soft)] max-h-[144px] overflow-y-auto overscroll-contain">
                {svc.proxy_rules.map((rule, idx) => (
                  <div key={idx} className="px-3 py-1.5 flex items-center justify-between gap-3 text-xs">
                    <span className="font-mono-code text-[var(--accent-blue)] shrink-0">{rule.location}</span>
                    <span className="font-mono-code text-[var(--text-2)] truncate" title={rule.target}>
                      {rule.target}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Logs */}
          <div className="flex-1 min-h-[180px] bg-[var(--log-bg)] border border-[var(--border)] rounded-xl overflow-hidden flex flex-col">
            <div className="px-3 py-2 bg-[var(--surface-2)] border-b border-[var(--border)] flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text)]">实时日志 · Live Logs</span>
              <div className="flex items-center gap-1.5">
                {svc?.source === 'pm2' && (
                  <>
                    <button
                      onClick={() => setStream('stdout')}
                      title="标准输出（正常运行日志）"
                      className={`font-mono-code text-xs px-2 py-0.5 rounded border transition ${
                        stream === 'stdout'
                          ? 'bg-[var(--btn-hover)] border-[var(--border-strong)] text-[var(--text)] font-semibold'
                          : 'bg-[var(--surface)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      stdout
                    </button>
                    <button
                      onClick={() => setStream('stderr')}
                      title="标准错误（报错与告警日志）"
                      className={`font-mono-code text-xs px-2 py-0.5 rounded border transition ${
                        stream === 'stderr'
                          ? 'bg-[#f87171]/12 border-[#f87171]/40 text-[var(--accent-red)] font-semibold'
                          : 'bg-[var(--surface)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      stderr
                    </button>
                  </>
                )}
                <span
                  className={`font-mono-code text-xs px-2 py-0.5 rounded border ${
                    connected
                      ? 'text-[var(--accent-green)] bg-[#22c55e]/12 border-[#22c55e]/30'
                      : 'text-[var(--muted)] bg-[var(--surface)] border-[var(--border)]'
                  }`}
                >
                  ● {connected ? '追踪中' : '已连接/待命'}
                </span>
              </div>
            </div>
            <div className="p-3 font-mono-code text-xs leading-[1.65] text-[var(--log-text)] overflow-y-auto flex-1 whitespace-pre-wrap break-all">
              {lines.length === 0 ? (
                <span className="text-[var(--muted)]">正在拉取日志...</span>
              ) : (
                lines.map((ln, idx) => {
                  const isWarn = /warn|retry/i.test(ln);
                  const isErr = /error|err\b|fail|exception|traceback/i.test(ln);
                  return (
                    <div
                      key={idx}
                      className={
                        isErr
                          ? 'bg-[var(--log-err-bg)] border-l-2 border-[#f87171] text-[var(--log-err-text)] -mx-3 px-2.5'
                          : isWarn
                            ? 'bg-[var(--log-warn-bg)] border-l-2 border-[#f59e0b] text-[var(--log-warn-text)] -mx-3 px-2.5'
                            : ''
                      }
                    >
                      {ln}
                    </div>
                  );
                })
              )}
              <div ref={logEndRef} />
            </div>
          </div>
        </div>
      </aside>
    </>
  );
};
