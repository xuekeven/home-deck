import React from 'react';
import { formatGiB, formatRate } from '../api';
import type { TelemetrySnapshot } from '../types';
import { Sparkline } from './Sparkline';

interface Props {
  data: TelemetrySnapshot | null;
}

function netStatusBadge(online: boolean, healthOk?: boolean, latencyMs?: number | null, offlineText = '离线') {
  if (!online) return { text: offlineText, cls: 'text-[var(--accent-red)]' };
  if (healthOk === false) return { text: '异常', cls: 'text-[var(--accent-red)]' };
  if (typeof latencyMs === 'number') {
    const cls = latencyMs >= 250 ? 'text-[var(--accent-amber)]' : 'text-[var(--accent-green)]';
    return { text: `正常 · ${latencyMs} ms`, cls };
  }
  return { text: '探测中', cls: 'text-[var(--muted)]' };
}

export const TelemetrySection: React.FC<Props> = ({ data }) => {
  if (!data) {
    return (
      <div className="space-y-3 mb-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[96px] rounded-xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[92px] rounded-xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const { cpu, memory, gpu, disk, network } = data;
  const swapMb = Math.round(memory.swap_used_bytes / (1024 * 1024));
  const gpuPctRaw = gpu.available && gpu.mem_total_mb ? ((gpu.mem_used_mb ?? 0) / gpu.mem_total_mb) * 100 : 0;
  const gpuPct = gpu.available && gpu.mem_total_mb ? Math.max(2, Math.round(gpuPctRaw)) : 0;

  const showGpu = !gpu.hidden;
  const showClash = !network.clash.hidden;
  const physStatus = netStatusBadge(network.physical.online, network.physical.health_ok, network.physical.latency_ms, '离线');
  const tsStatus = netStatusBadge(network.tailscale.online, network.tailscale.health_ok, network.tailscale.latency_ms, '未连接');
  const clashStatus = netStatusBadge(network.clash.online, network.clash.health_ok, network.clash.latency_ms, '未连接');

  return (
    <div className="space-y-3 mb-5">
      {/* Row 1: Hardware cards (4 on homeserver, 3 on txserver) */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${showGpu ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-3`}>
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3.5 py-3 flex flex-col justify-between min-h-[96px]">
          <div className="flex items-center justify-between text-xs text-[var(--muted)] font-medium">
            <span className="num">CPU{cpu.temp_c != null ? ` · ${cpu.temp_c}°C` : ''}</span>
          </div>
          <div className="flex items-end justify-between gap-2 my-1">
            <span className="text-[17px] font-semibold tracking-tight num">{cpu.percent.toFixed(1)}%</span>
            <Sparkline values={cpu.history} stroke="#38bdf8" fill="rgba(56,189,248,0.12)" width={84} height={26} />
          </div>
          <div className="text-xs text-[var(--muted)] truncate">
            {cpu.model} · {cpu.cores} 核 {cpu.threads} 线程
          </div>
        </div>

        {showGpu && (
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3.5 py-3 flex flex-col justify-between min-h-[96px]">
          <div className="flex items-center justify-between text-xs text-[var(--muted)] font-medium">
            <span className="num">GPU{gpu.available && gpu.temp_c != null ? ` · ${gpu.temp_c}°C` : ''}</span>
            {gpu.available ? (
              <span className="num text-[var(--accent-purple)] font-semibold">{gpuPctRaw.toFixed(0)}%</span>
            ) : (
              <span className="text-[var(--accent-amber)] font-semibold">异常</span>
            )}
          </div>
          <div className="text-[16.5px] font-semibold tracking-tight num truncate mt-1">
            {gpu.available ? `${gpu.mem_used_mb} MB / ${((gpu.mem_total_mb ?? 0) / 1024).toFixed(0)} GB` : 'NVIDIA GPU'}
          </div>
          <div className="h-[5px] rounded-full bg-[var(--track)] overflow-hidden my-2">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${gpu.available ? Math.min(100, gpuPct) : 100}%`,
                background: gpu.available
                  ? 'linear-gradient(90deg, #8b5cf6, #a78bfa)'
                  : 'rgba(245,158,11,0.5)',
              }}
            />
          </div>
          <div className="text-xs text-[var(--muted)] truncate num">
            {gpu.available ? `${gpu.name} · 驱动版本 ${gpu.driver_version}` : gpu.error || '无法读取 GPU'}
          </div>
        </div>
        )}

        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3.5 py-3 flex flex-col justify-between min-h-[96px]">
          <div className="flex items-center justify-between text-xs text-[var(--muted)] font-medium">
            <span>RAM</span>
            <span className="num text-[var(--accent-amber)] font-semibold">{memory.percent.toFixed(0)}%</span>
          </div>
          <div className="text-[16.5px] font-semibold tracking-tight num mt-1">
            {formatGiB(memory.used_bytes)} / {formatGiB(memory.total_bytes)} GB
          </div>
          <div className="h-[5px] rounded-full bg-[var(--track)] overflow-hidden my-2">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.min(100, memory.percent)}%`,
                background: 'linear-gradient(90deg, #f59e0b, #fbbf24)',
              }}
            />
          </div>
          <div className="text-xs text-[var(--muted)] num truncate">
            虚拟内存 {swapMb} MB · 可用 {formatGiB(memory.available_bytes)} GB
          </div>
        </div>

        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3.5 py-3 flex flex-col justify-between min-h-[96px]">
          <div className="flex items-center justify-between text-xs text-[var(--muted)] font-medium">
            <span>{disk.type || 'HDD'}</span>
            <span className="num text-[var(--accent-green)] font-semibold">{disk.percent.toFixed(0)}%</span>
          </div>
          <div className="text-[16.5px] font-semibold tracking-tight num mt-1">
            {formatGiB(disk.used_bytes)} / {formatGiB(disk.total_bytes)} GB
          </div>
          <div className="h-[5px] rounded-full bg-[var(--track)] overflow-hidden my-2">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.min(100, disk.percent)}%`,
                background: 'linear-gradient(90deg, #16a34a, #4ade80)',
              }}
            />
          </div>
          <div className="text-xs text-[var(--muted)] num truncate">
            剩余 {formatGiB(disk.free_bytes)} GB
          </div>
        </div>
      </div>

      {/* Row 2: Network cards (3 on homeserver, 2 on txserver) */}
      <div className={`grid grid-cols-1 ${showClash ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-3`}>
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3.5 py-3 flex flex-col justify-between min-h-[92px]">
          <div className="flex items-center justify-between text-xs font-medium">
            <span className="text-[var(--muted)]">Network</span>
            <span className={`num ${physStatus.cls}`}>● {physStatus.text}</span>
          </div>
          <div className="flex items-end justify-between gap-3 my-1">
            <div className="flex items-center gap-3 text-[13px] font-semibold num flex-wrap">
              <span className="text-[var(--accent-blue)]">↓ {formatRate(network.physical.rx_bps)}</span>
              <span className="text-[var(--accent-amber)] font-medium">↑ {formatRate(network.physical.tx_bps)}</span>
            </div>
            <Sparkline
              values={network.physical.rx_history}
              secondaryValues={network.physical.tx_history}
              stroke="#38bdf8"
              width={86}
              height={26}
            />
          </div>
          <div className="text-xs text-[var(--muted)] num truncate">
            物理网卡 {network.physical.iface}{network.physical.ip ? ` · ${network.physical.ip}` : ''}
          </div>
        </div>

        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3.5 py-3 flex flex-col justify-between min-h-[92px]">
          <div className="flex items-center justify-between text-xs font-medium">
            <span className="text-[var(--muted)]">Network（Tailscale）</span>
            <span className={`num ${tsStatus.cls}`}>● {tsStatus.text}</span>
          </div>
          <div className="flex items-end justify-between gap-3 my-1">
            <div className="flex items-center gap-3 text-[13px] font-semibold num flex-wrap">
              <span className="text-[var(--accent-blue)]">↓ {formatRate(network.tailscale.rx_bps)}</span>
              <span className="text-[var(--accent-amber)] font-medium">↑ {formatRate(network.tailscale.tx_bps)}</span>
            </div>
            <Sparkline
              values={network.tailscale.rx_history}
              secondaryValues={network.tailscale.tx_history}
              stroke="#22c55e"
              width={86}
              height={26}
            />
          </div>
          <div className="text-xs text-[var(--muted)] num truncate">
            {network.tailscale.ip || 'tailscale0'}
            {network.tailscale.host ? ` · ${network.tailscale.host}` : ''}
          </div>
        </div>

        {showClash && (
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl px-3.5 py-3 flex flex-col justify-between min-h-[92px]">
          <div className="flex items-center justify-between text-xs font-medium">
            <span className="text-[var(--muted)]">Network（Clash）</span>
            <span className={`num ${clashStatus.cls}`}>● {clashStatus.text}</span>
          </div>
          <div className="flex items-end justify-between gap-3 my-1">
            <div className="flex items-center gap-3 text-[13px] font-semibold num flex-wrap">
              <span className="text-[var(--accent-blue)]">↓ {formatRate(network.clash.rx_bps)}</span>
              <span className="text-[var(--accent-amber)] font-medium">↑ {formatRate(network.clash.tx_bps)}</span>
            </div>
            <Sparkline
              values={network.clash.rx_history}
              secondaryValues={network.clash.tx_history}
              stroke="#a78bfa"
              width={86}
              height={26}
            />
          </div>
          <div className="text-xs text-[var(--muted)] num truncate">
            {network.clash.online
              ? `Mihomo · ${network.clash.connections} 连接`
              : network.clash.error || 'Mihomo API 不可达'}
          </div>
        </div>
        )}
      </div>
    </div>
  );
};
