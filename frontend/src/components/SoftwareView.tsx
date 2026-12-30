import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Folder, Pencil } from 'lucide-react';
import { formatCwd } from '../api';
import type { SoftwareItem } from '../types';
import { SectionHeader } from './SectionHeader';
import { resolveColKeys } from './ServiceTable';

export const SOFTWARE_DEFAULT_COLUMNS = [
  { id: 'name', label: '软件名称', defaultWidth: 210, minWidth: 130 },
  { id: 'category', label: '分类', defaultWidth: 140, minWidth: 90 },
  { id: 'version', label: '版本', defaultWidth: 150, minWidth: 90 },
  { id: 'status', label: '状态', defaultWidth: 110, minWidth: 84 },
  { id: 'path', label: '安装路径', defaultWidth: 230, minWidth: 120 },
  { id: 'note', label: '用途说明', defaultWidth: 280, minWidth: 120 },
];

interface Props {
  items: SoftwareItem[];
  categories: string[];
  loading: boolean;
  search: string;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  colOrder?: string[];
  savedWidths?: number[];
  onWidthsChange?: (widths: number[]) => void;
  onEdit: (item: SoftwareItem) => void;
  onManageCategories: () => void;
  onReorder: () => void;
}

const CAT_STYLE_POOL = [
  'text-[var(--badge-systemd-text)] bg-[#a78bfa]/10 border-[#a78bfa]/28',
  'text-[var(--badge-pm2-text)] bg-[#38bdf8]/10 border-[#38bdf8]/25',
  'text-[var(--badge-user-text)] bg-[#10b981]/10 border-[#10b981]/28',
  'text-[var(--badge-cron-text)] bg-[#f59e0b]/10 border-[#f59e0b]/28',
];

function getCatStyle(cat: string, orderedCats: string[]): string {
  const idx = orderedCats.indexOf(cat);
  if (idx >= 0) return CAT_STYLE_POOL[idx % CAT_STYLE_POOL.length];
  return CAT_STYLE_POOL[2];
}

function statusBadge(st: string): { dot: string; text: string } {
  if (st.includes('运行')) return { dot: 'bg-[#22c55e]', text: 'text-[var(--accent-green)]' };
  if (st === '未运行') return { dot: 'bg-[#646b78]', text: 'text-[var(--muted)]' };
  return { dot: 'bg-[#38bdf8]', text: 'text-[var(--text-2)]' };
}

export const SoftwareView: React.FC<Props> = ({
  items,
  categories: configuredCategories,
  loading,
  search,
  collapsed = false,
  onToggleCollapse,
  colOrder,
  savedWidths,
  onWidthsChange,
  onEdit,
  onManageCategories,
  onReorder,
}) => {
  const [cat, setCat] = useState<string | null>(null);

  const orderedCols = useMemo(() => {
    const keys = resolveColKeys(SOFTWARE_DEFAULT_COLUMNS, colOrder);
    return keys.map((k) => SOFTWARE_DEFAULT_COLUMNS.find((c) => c.id === k)!);
  }, [colOrder]);
  const defaultWidths = useMemo(() => orderedCols.map((c) => c.defaultWidth), [orderedCols]);
  const minWidths = useMemo(() => orderedCols.map((c) => c.minWidth), [orderedCols]);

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

  const categories = useMemo(() => {
    const merged = [...configuredCategories];
    for (const it of items) {
      if (it.category && !merged.includes(it.category)) merged.push(it.category);
    }
    return merged;
  }, [configuredCategories, items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (cat && it.category !== cat) return false;
      if (!q) return true;
      return `${it.name} ${it.category} ${it.version} ${it.path} ${it.note} ${it.status}`.toLowerCase().includes(q);
    });
  }, [items, cat, search]);

  return (
    <div>
      <div className="flex items-center justify-between gap-2 flex-wrap min-h-7 mb-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={() => setCat(null)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
              cat === null
                ? 'bg-[#22c55e]/12 border-[#22c55e]/40 text-[var(--accent-green)]'
                : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            全部分类 {items.length}
          </button>
          {categories.map((c) => (
            <button
              key={c}
              onClick={() => setCat((prev) => (prev === c ? null : c))}
              className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                cat === c
                  ? 'bg-[var(--surface-2)] border-[#38bdf8]/40 text-[var(--accent-blue)]'
                  : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-2)] hover:text-[var(--text)]'
              }`}
            >
              {c}
            </button>
          ))}
          <button
            type="button"
            onClick={onManageCategories}
            title="编辑分类"
            className="w-6 h-6 rounded-md text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] grid place-items-center transition"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <SectionHeader
        title="安装软件"
        count={filtered.length}
        onReorder={onReorder}
        reorderTitle="调整安装软件顺序"
        collapsed={collapsed}
        onToggleCollapse={onToggleCollapse}
      />

      {!collapsed &&
        (loading && items.length === 0 ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 rounded-xl bg-[var(--surface)] border border-[var(--border)] animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* Desktop read-only table */}
          <div className="hidden md:block bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-x-auto">
            <table className="table-fixed border-collapse w-full" style={{ minWidth: `${totalWidth}px` }}>
              <colgroup>
                {colWidths.map((w, i) => (
                  <col key={i} style={{ width: `${w}px` }} />
                ))}
              </colgroup>
              <thead>
                <tr className="bg-[var(--table-head)] text-left text-xs text-[var(--muted)] border-b border-[var(--border-soft)]">
                  {orderedCols.map((c, i) => (
                    <th key={c.id} className="relative py-3 px-4 font-semibold text-left select-none whitespace-nowrap">
                      {c.label}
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
                {filtered.map((it) => {
                  const st = statusBadge(it.status);
                  const cells: Record<string, React.ReactNode> = {
                    name: (
                      <td key="name" className="py-3 px-4 overflow-hidden">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[14px] font-semibold text-[var(--text)] truncate" title={it.name}>
                            {it.name}
                          </span>
                          <button
                            onClick={() => onEdit(it)}
                            title="编辑软件信息"
                            className="w-5 h-5 rounded-md text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] grid place-items-center shrink-0 opacity-65 hover:opacity-100 transition"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    ),
                    category: (
                      <td key="category" className="py-3 px-4 overflow-hidden">
                        <span
                          className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-md border whitespace-nowrap ${getCatStyle(
                            it.category,
                            categories,
                          )}`}
                        >
                          {it.category}
                        </span>
                      </td>
                    ),
                    version: (
                      <td key="version" className="py-3 px-4 font-mono-code text-xs text-[var(--text-2)] num truncate" title={it.version}>
                        {it.version}
                      </td>
                    ),
                    status: (
                      <td key="status" className="py-3 px-4 text-xs overflow-hidden">
                        <span className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${st.text}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                          {it.status}
                        </span>
                      </td>
                    ),
                    path: (
                      <td key="path" className="py-3 px-4 overflow-hidden">
                        <div
                          className="flex items-center gap-1.5 font-mono-code text-xs text-[var(--muted)] min-w-0"
                          title={it.path}
                        >
                          <Folder className="w-3 h-3 shrink-0 opacity-75" />
                          <span className="truncate">{formatCwd(it.path)}</span>
                        </div>
                      </td>
                    ),
                    note: (
                      <td key="note" className="py-3 px-4 text-xs text-[var(--text-2)] truncate" title={it.note || undefined}>
                        {it.note}
                      </td>
                    ),
                  };
                  return (
                    <tr key={it.id} className="border-b border-[var(--border-soft)] last:border-b-0 hover:bg-white/[0.015]">
                      {orderedCols.map((c) => cells[c.id])}
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-[var(--muted)] text-sm">
                      没有匹配的软件
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {filtered.map((it) => {
              const st = statusBadge(it.status);
              return (
                <article key={it.id} className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[14px] font-semibold text-[var(--text)] truncate">{it.name}</span>
                      <button
                        onClick={() => onEdit(it)}
                        title="编辑软件信息"
                        className="w-5 h-5 rounded-md text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] grid place-items-center shrink-0 opacity-70 hover:opacity-100 transition"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    </div>
                    <span className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${st.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                      {it.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span
                      className={`text-xs font-semibold px-1.5 py-0.5 rounded border ${getCatStyle(
                        it.category,
                        categories,
                      )}`}
                    >
                      {it.category}
                    </span>
                    <span className="font-mono-code text-[var(--text-2)] num">{it.version}</span>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono-code text-xs text-[var(--muted)] truncate">
                    <Folder className="w-3 h-3 shrink-0 opacity-75" />
                    <span className="truncate">{formatCwd(it.path)}</span>
                  </div>
                  <div className="text-xs text-[var(--text-2)]">{it.note}</div>
                </article>
              );
            })}
            {filtered.length === 0 && (
              <div className="py-10 text-center text-[var(--muted)] text-sm bg-[var(--surface)] border border-[var(--border)] rounded-xl">
                没有匹配的软件
              </div>
            )}
          </div>
        </>
      ))}
    </div>
  );
};
