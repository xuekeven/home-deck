import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ServiceItem } from '../types';

interface Props {
  svc: ServiceItem | null;
  action: 'start' | 'stop' | 'restart' | null;
  warning: string;
  onCancel: () => void;
  onConfirm: () => void;
}

const LABEL: Record<string, string> = {
  start: '启动',
  stop: '停止',
  restart: '重启',
};

export const ConfirmModal: React.FC<Props> = ({ svc, action, warning, onCancel, onConfirm }) => {
  if (!svc || !action) return null;
  return (
    <div className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[3px] flex items-center justify-center p-4">
      <div className="w-[min(440px,96vw)] bg-[var(--surface)] border border-[var(--border-strong)] rounded-2xl p-5 shadow-2xl">
        <h3 className="text-[16px] font-semibold flex items-center gap-2 text-[var(--text)]">
          <AlertTriangle className="w-4.5 h-4.5 text-[var(--accent-amber)]" />
          确认{LABEL[action]}受保护服务：{svc.label}
        </h3>
        <p className="text-[13px] text-[var(--text-2)] mt-2 leading-relaxed">
          来源 <code className="font-mono-code bg-[var(--surface-2)] border border-[var(--border)] px-1.5 py-0.5 rounded">{svc.source_label}</code>
          {svc.port_label ? (
            <>
              {' '}
              · <code className="font-mono-code bg-[var(--surface-2)] border border-[var(--border)] px-1.5 py-0.5 rounded num">{svc.port_label}</code>
            </>
          ) : null}
          ，确认要执行 <strong>{LABEL[action]}</strong> 吗？
        </p>
        <div className="mt-3 p-3 rounded-xl bg-[#f59e0b]/10 border border-[#f59e0b]/30 text-[var(--log-warn-text)] text-xs leading-relaxed">
          ⚠ 影响提示：{warning}
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            onClick={onCancel}
            className="h-9 px-4 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] hover:text-[var(--text)] text-xs font-medium"
          >
            取消
          </button>
          <button
            onClick={onConfirm}
            className={`h-9 px-4 rounded-lg text-xs font-semibold border ${
              action === 'stop'
                ? 'bg-[#f87171]/15 border-[#f87171]/40 text-[var(--log-err-text)] hover:bg-[#f87171]/25'
                : 'bg-[#f59e0b]/20 border-[#f59e0b]/45 text-[var(--log-warn-text)] hover:bg-[#f59e0b]/30'
            }`}
          >
            确认{LABEL[action]}
          </button>
        </div>
      </div>
    </div>
  );
};
