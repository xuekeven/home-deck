import React from 'react';
import { RefreshCw, X } from 'lucide-react';
import type { DiscoveryResponse } from '../types';

interface Props {
  open: boolean;
  discovery: DiscoveryResponse | null;
  softwareCount: number;
  syncAgo: number;
  scanning: boolean;
  onRescan: () => void;
  onClose: () => void;
}

const SOURCE_DESC: Record<string, string> = {
  docker: '直连 /var/run/docker.sock 读取全部容器状态、健康度、映射端口与内存占用。',
  pm2: '调用 pm2 jlist 读取进程状态、监听端口（含子进程树）、内存与累计重启次数 ↺。',
  systemd: '扫描 /etc/systemd/system/ 自定义服务及基础设施白名单，批量读取单元状态。',
  systemd_user: '扫描 ~/.config/systemd/user/ 下的用户级常驻服务（如 PostgreSQL、agy）。',
  timers_cron: '汇总系统 Timer、用户 Timer 与 crontab 规则（按注释块自动折叠分组）。',
  nginx: '解析 sites-enabled/ 与 snippets/*.conf（按 mtime 缓存），自动把反代路径绑定到对应端口。',
  repos: '扫描 ~/repos/ 下存在 PM2 或 Compose 配置但尚未运行的项目（如 wework-send）。',
};

export const DiscoveryModal: React.FC<Props> = ({
  open,
  discovery,
  softwareCount,
  syncAgo,
  scanning,
  onRescan,
  onClose,
}) => {
  if (!open) return null;

  const sources = discovery?.sources ?? [];
  const syncAgoText = syncAgo >= 60 ? `${Math.floor(syncAgo / 60)} 分钟前` : `${syncAgo} 秒前`;

  return (
    <div
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[3px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-[min(640px,96vw)] max-h-[88vh] bg-[var(--surface)] border border-[var(--border-strong)] rounded-2xl shadow-2xl flex flex-col overflow-hidden overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[15.5px] font-semibold text-[var(--text)]">自动发现机制说明</h3>
            <p className="text-xs text-[var(--muted)] mt-0.5 num">
              上次同步：{syncAgoText} · 耗时 {discovery?.duration_ms ?? 0} ms
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] hover:text-[var(--text)] grid place-items-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto overscroll-contain space-y-4">
          {/* Clear sync frequency summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-3 py-2.5">
              <div className="text-xs text-[var(--muted)]">服务列表自动同步</div>
              <div className="text-[15px] font-bold text-[var(--accent-green)] mt-0.5 num">每 10 分钟</div>
              <div className="text-xs text-[var(--muted)] mt-0.5">服务 / 定时任务 / 软件</div>
            </div>
            <div className="bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-3 py-2.5">
              <div className="text-xs text-[var(--muted)]">硬件与三层网络</div>
              <div className="text-[15px] font-bold text-[var(--accent-blue)] mt-0.5 num">每 3 秒</div>
              <div className="text-xs text-[var(--muted)] mt-0.5">SSE 实时推送曲线</div>
            </div>
            <div className="bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-3 py-2.5">
              <div className="text-xs text-[var(--muted)]">网络连通性探测</div>
              <div className="text-[15px] font-bold text-[var(--accent-amber)] mt-0.5 num">每 30 秒</div>
              <div className="text-xs text-[var(--muted)] mt-0.5">后端缓存探测公网 · Tailscale · Clash 延迟</div>
            </div>
            <div className="bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-3 py-2.5">
              <div className="text-xs text-[var(--muted)]">手动重扫 / 缓存</div>
              <div className="text-[15px] font-bold text-[var(--text)] mt-0.5 num">10 秒缓存</div>
              <div className="text-xs text-[var(--muted)] mt-0.5">点「立即重新扫描」跳过缓存</div>
            </div>
          </div>

          <div className="text-[12.5px] text-[var(--text-2)] leading-relaxed bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-3.5 py-2.5">
            HomeDeck 不需要手工添加服务。每次检查会并发扫描下面 <strong>8 类来源</strong>（含「安装软件」），按监听端口和名字自动合并，并自动匹配{' '}
            <code className="font-mono-code bg-[var(--surface)] border border-[var(--border)] px-1 py-0.5 rounded text-xs">
              Nginx
            </code>{' '}
            的访问地址。其中 <code>systemd</code> 是系统级服务（需 sudo），<code>user</code> 是用户级 systemd 服务（无需 sudo）。
          </div>

          <div className="space-y-2">
            {sources.map((src) => (
              <div
                key={src.key}
                className="flex items-start justify-between gap-3 bg-[var(--subrow-bg)] border border-[var(--border-soft)] rounded-xl px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text)]">
                    <span className={src.ok ? 'text-[var(--accent-green)] font-bold' : 'text-[var(--accent-amber)] font-bold'}>
                      {src.ok ? '✓' : '!'}
                    </span>
                    <span>{src.label}</span>
                  </div>
                  <p className="text-[12px] text-[var(--muted)] mt-0.5 leading-relaxed">
                    {SOURCE_DESC[src.key] || '自动探测来源'}
                  </p>
                  {src.error && (
                    <p className="text-xs text-[var(--accent-red)] mt-1 font-mono-code break-all">
                      错误：{src.error}
                    </p>
                  )}
                </div>
                <span className="font-mono-code text-xs font-semibold px-2 py-0.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-2)] shrink-0 num">
                  {src.count} 项
                </span>
              </div>
            ))}
            <div className="flex items-start justify-between gap-3 bg-[var(--subrow-bg)] border border-[var(--border-soft)] rounded-xl px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text)]">
                  <span className="text-[var(--accent-green)] font-bold">✓</span>
                  <span>安装软件</span>
                </div>
                <p className="text-[12px] text-[var(--muted)] mt-0.5 leading-relaxed">
                  扫描 ~/.local/bin、Node / nvm、PM2、pnpm、Go、Chrome 等已安装软件与版本。
                </p>
              </div>
              <span className="font-mono-code text-xs font-semibold px-2 py-0.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-2)] shrink-0 num">
                {softwareCount} 项
              </span>
            </div>
          </div>

          <div className="text-xs text-[var(--muted)] leading-relaxed border-t border-[var(--border-soft)] pt-3">
            提示：想修改中文名称、调整重启预警阈值或隐藏某项服务，可直接点右上角齿轮图标编辑{' '}
            <code className="font-mono-code bg-[var(--surface-2)] border border-[var(--border)] px-1 py-0.5 rounded">
              overrides.yaml
            </code>
            。
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-end gap-2">
          <button
            onClick={onRescan}
            disabled={scanning}
            className="h-9 px-3.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--btn-hover)] disabled:opacity-50 text-[var(--text)] text-xs font-medium inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? '扫描中...' : '立即重新扫描'}
          </button>
          <button
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-[var(--border-strong)] bg-[var(--btn-bg)] hover:bg-[var(--btn-hover)] text-[var(--text)] text-xs font-medium"
          >
            知道了
          </button>
        </div>
      </div>
    </div>
  );
};
