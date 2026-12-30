import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, RotateCcw, Save, X } from 'lucide-react';

export interface OrderEntry {
  id: string;
  label: string;
  status?: string;
}

interface Props {
  open: boolean;
  title: string;
  items: OrderEntry[];
  columns?: OrderEntry[];
  onClose: () => void;
  onSave: (ids: string[]) => Promise<void>;
  onSaveColumns?: (keys: string[]) => Promise<void>;
}

export const OrderModal: React.FC<Props> = ({
  open,
  title,
  items,
  columns,
  onClose,
  onSave,
  onSaveColumns,
}) => {
  const hasColumns = Boolean(columns && columns.length > 0 && onSaveColumns);
  const [mode, setMode] = useState<'rows' | 'cols'>('rows');
  const [rowList, setRowList] = useState<OrderEntry[]>([]);
  const [colList, setColList] = useState<OrderEntry[]>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setMode('rows');
      setRowList([...items]);
      setColList(columns ? [...columns] : []);
      setDragIdx(null);
      setOverIdx(null);
    }
    wasOpenRef.current = open;
  }, [open, items, columns]);

  if (!open) return null;

  const isCols = mode === 'cols' && hasColumns;
  const activeList = isCols ? colList : rowList;
  const setActiveList = isCols ? setColList : setRowList;

  const move = (from: number, to: number) => {
    if (to < 0 || to >= activeList.length || from === to) return;
    setActiveList((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      if (isCols && onSaveColumns) {
        await onSaveColumns(colList.map((i) => i.id));
      } else {
        await onSave(rowList.map((i) => i.id));
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      if (isCols && onSaveColumns) {
        await onSaveColumns([]);
      } else {
        await onSave([]);
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[3px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-[min(480px,96vw)] max-h-[85vh] bg-[var(--surface)] border border-[var(--border-strong)] rounded-2xl shadow-2xl flex flex-col overflow-hidden overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[var(--text)]">调整「{title}」顺序</h3>
            <p className="text-xs text-[var(--muted)] mt-0.5">支持拖拽排序，或使用右侧上下箭头调整</p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] hover:text-[var(--text)] grid place-items-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {hasColumns && (
          <div className="px-4 pt-3 pb-1">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--surface-2)] border border-[var(--border)]">
              <button
                type="button"
                onClick={() => {
                  setMode('rows');
                  setDragIdx(null);
                  setOverIdx(null);
                }}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
                  !isCols
                    ? 'bg-[var(--surface)] text-[var(--accent-green)] shadow-[inset_0_0_0_1px_rgba(34,197,94,0.3)] font-semibold'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                行顺序
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('cols');
                  setDragIdx(null);
                  setOverIdx(null);
                }}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
                  isCols
                    ? 'bg-[var(--surface)] text-[var(--accent-green)] shadow-[inset_0_0_0_1px_rgba(34,197,94,0.3)] font-semibold'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                列顺序
              </button>
            </div>
          </div>
        )}

        <div className="p-4 overflow-y-auto overscroll-contain space-y-1.5 flex-1">
          {activeList.map((item, idx) => (
            <div
              key={item.id}
              draggable
              onDragStart={() => setDragIdx(idx)}
              onDragOver={(e) => {
                e.preventDefault();
                if (overIdx !== idx) setOverIdx(idx);
              }}
              onDragLeave={() => {
                if (overIdx === idx) setOverIdx(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIdx !== null && dragIdx !== idx) {
                  move(dragIdx, idx);
                }
                setDragIdx(null);
                setOverIdx(null);
              }}
              onDragEnd={() => {
                setDragIdx(null);
                setOverIdx(null);
              }}
              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border select-none cursor-grab active:cursor-grabbing transition ${
                dragIdx === idx
                  ? 'opacity-45 border-[var(--border-strong)] bg-[var(--surface-2)]'
                  : overIdx === idx
                    ? 'border-[#22c55e] bg-[#22c55e]/10'
                    : 'border-[var(--border-soft)] bg-[var(--subrow-bg)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <GripVertical className="w-4 h-4 text-[var(--muted)] shrink-0" />
                <span className="font-mono-code text-xs text-[var(--muted)] w-5 num">{idx + 1}</span>
                {!isCols && item.status && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      item.status === 'running' ? 'bg-[#22c55e]' : 'bg-[#646b78]'
                    }`}
                  />
                )}
                <span className="text-[13px] font-medium text-[var(--text)] truncate">{item.label}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => move(idx, idx - 1)}
                  title="上移"
                  className="w-7 h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--btn-hover)] disabled:opacity-30 text-[var(--text-2)] grid place-items-center"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === activeList.length - 1}
                  onClick={() => move(idx, idx + 1)}
                  title="下移"
                  className="w-7 h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--btn-hover)] disabled:opacity-30 text-[var(--text-2)] grid place-items-center"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between gap-2">
          <button
            disabled={saving}
            onClick={handleReset}
            className="h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--btn-hover)] disabled:opacity-50 text-[var(--text-2)] text-xs font-medium inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {isCols ? '恢复默认列序' : '恢复默认'}
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="h-9 px-3.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text-2)] text-xs font-medium"
            >
              取消
            </button>
            <button
              disabled={saving}
              onClick={handleSave}
              className="h-9 px-4 rounded-lg border border-[#22c55e] bg-[#1ea853] hover:bg-[#25ba5e] disabled:opacity-50 text-[#07130b] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中...' : '保存顺序'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
