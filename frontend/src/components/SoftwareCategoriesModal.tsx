import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';

export const DEFAULT_SOFTWARE_CATEGORIES = ['AI / 开发工具', '运行时 / 包管理', '浏览器 / 工具'];

interface Props {
  open: boolean;
  categories: string[];
  onClose: () => void;
  onSave: (nextCategories: string[], renames: Array<{ from: string; to: string }>) => Promise<void>;
}

interface Row {
  id: number;
  original: string | null;
  value: string;
}

export const SoftwareCategoriesModal: React.FC<Props> = ({ open, categories, onClose, onSave }) => {
  const [rows, setRows] = useState<Row[]>([]);
  const [newCat, setNewCat] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRows(categories.map((c, idx) => ({ id: idx + 1, original: c, value: c })));
    setNewCat('');
  }, [open, categories]);

  if (!open) return null;

  const move = (from: number, to: number) => {
    if (to < 0 || to >= rows.length || from === to) return;
    setRows((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const addCategory = () => {
    const trimmed = newCat.trim();
    if (!trimmed) return;
    if (rows.some((r) => r.value.trim() === trimmed)) return;
    setRows((prev) => [...prev, { id: Date.now(), original: null, value: trimmed }]);
    setNewCat('');
  };

  const handleSave = async () => {
    const seen = new Set<string>();
    const nextCategories: string[] = [];
    const renames: Array<{ from: string; to: string }> = [];
    for (const row of rows) {
      const val = row.value.trim();
      if (!val || seen.has(val)) continue;
      seen.add(val);
      nextCategories.push(val);
      if (row.original && row.original !== val) {
        renames.push({ from: row.original, to: val });
      }
    }
    if (nextCategories.length === 0) return;
    setSaving(true);
    try {
      await onSave(nextCategories, renames);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await onSave(DEFAULT_SOFTWARE_CATEGORIES, []);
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
        className="w-[min(460px,96vw)] max-h-[85vh] bg-[var(--surface)] border border-[var(--border-strong)] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[var(--text)]">管理软件分类</h3>
            <p className="text-xs text-[var(--muted)] mt-0.5">支持重命名、新增、删除与调整顺序</p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] grid place-items-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-2 overflow-y-auto overscroll-contain flex-1">
          {rows.map((row, idx) => (
            <div key={row.id} className="flex items-center gap-1.5">
              <input
                value={row.value}
                onChange={(e) => {
                  const val = e.target.value;
                  setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, value: val } : r)));
                }}
                className="flex-1 h-9 px-3 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none text-[13px] text-[var(--text)]"
              />
              <button
                type="button"
                disabled={idx === 0}
                onClick={() => move(idx, idx - 1)}
                title="上移"
                className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] disabled:opacity-30 text-[var(--text-2)] grid place-items-center shrink-0"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={idx === rows.length - 1}
                onClick={() => move(idx, idx + 1)}
                title="下移"
                className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] disabled:opacity-30 text-[var(--text-2)] grid place-items-center shrink-0"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={rows.length <= 1}
                onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                title="删除分类"
                className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[#f87171]/12 hover:border-[#f87171]/35 hover:text-[var(--accent-red)] disabled:opacity-30 text-[var(--muted)] grid place-items-center shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}

          <div className="flex items-center gap-1.5 pt-2 border-t border-[var(--border-soft)]">
            <input
              value={newCat}
              onChange={(e) => setNewCat(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCategory();
                }
              }}
              placeholder="输入新分类名称，回车添加..."
              className="flex-1 h-9 px-3 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none text-[13px] text-[var(--text)]"
            />
            <button
              type="button"
              onClick={addCategory}
              className="h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] hover:text-[var(--text)] text-xs font-medium inline-flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              添加
            </button>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-between gap-2">
          <button
            disabled={saving}
            onClick={handleReset}
            className="h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--btn-hover)] disabled:opacity-50 text-[var(--text-2)] text-xs font-medium inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            恢复默认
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
              {saving ? '保存中...' : '保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
