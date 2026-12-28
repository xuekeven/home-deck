import React from 'react';
import { ChevronDown, ChevronUp, Pencil } from 'lucide-react';

interface Props {
  title: string;
  count: number;
  onReorder?: () => void;
  reorderTitle?: string;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const SectionHeader: React.FC<Props> = ({
  title,
  count,
  onReorder,
  reorderTitle,
  collapsed = false,
  onToggleCollapse,
}) => {
  return (
    <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-2)]">
        <span>{title}</span>
        <span className="font-mono-code text-xs text-[var(--muted)] bg-[var(--surface-2)] border border-[var(--border)] px-2 py-0.5 rounded-full num">
          {count}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        {onReorder && (
          <button
            type="button"
            onClick={onReorder}
            title={reorderTitle || `调整${title}顺序`}
            className="w-7 h-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)] hover:border-[var(--border-strong)] text-[var(--muted)] hover:text-[var(--text)] grid place-items-center transition"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title={collapsed ? `展开${title}` : `收起${title}`}
            className="w-7 h-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-2)] hover:border-[var(--border-strong)] text-[var(--muted)] hover:text-[var(--text)] grid place-items-center transition"
          >
            {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>
    </div>
  );
};
