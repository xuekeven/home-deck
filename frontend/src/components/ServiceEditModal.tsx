import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, RotateCcw, Save, X } from 'lucide-react';
import type { ServiceOverridePatch } from '../api';
import type { ServiceItem } from '../types';

interface Props {
  svc: ServiceItem | null;
  onClose: () => void;
  onSave: (svc: ServiceItem, updates: ServiceOverridePatch) => Promise<void>;
}

export const ServiceEditModal: React.FC<Props> = ({ svc, onClose, onSave }) => {
  const [label, setLabel] = useState('');
  const [group, setGroup] = useState<'app' | 'infra'>('app');
  const [url, setUrl] = useState('');
  const [cwd, setCwd] = useState('');
  const [warning, setWarning] = useState('');
  const [isProtected, setIsProtected] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [threshold, setThreshold] = useState('5');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!groupMenuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (groupMenuRef.current && !groupMenuRef.current.contains(e.target as Node)) {
        setGroupMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [groupMenuOpen]);

  useEffect(() => {
    if (!svc) return;
    setLabel(svc.label || svc.name);
    setGroup(svc.group);
    setUrl(svc.custom_url || '');
    setCwd(svc.cwd || '');
    setWarning(svc.warning || '');
    setIsProtected(Boolean(svc.protected));
    setHidden(false);
    setThreshold(String(svc.restart_warn_threshold ?? 5));
    setTags(svc.tags ? [...svc.tags] : []);
    setTagInput('');
    setGroupMenuOpen(false);
  }, [svc]);

  if (!svc) return null;

  const addTag = () => {
    const t = tagInput.trim();
    if (!t || tags.includes(t)) {
      setTagInput('');
      return;
    }
    setTags((prev) => [...prev, t]);
    setTagInput('');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const th = Number(threshold);
      const pendingTag = tagInput.trim();
      const finalTags = pendingTag && !tags.includes(pendingTag) ? [...tags, pendingTag] : tags;
      await onSave(svc, {
        label: label.trim(),
        group,
        url: url.trim(),
        cwd: cwd.trim(),
        warning: warning.trim(),
        protected: isProtected,
        hidden,
        restart_warn_threshold: Number.isFinite(th) && th > 0 ? Math.round(th) : 5,
        tags: finalTags,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await onSave(svc, { reset: true });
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
        className="w-[min(520px,96vw)] max-h-[88vh] bg-[var(--surface)] border border-[var(--border-strong)] rounded-2xl shadow-2xl flex flex-col overflow-hidden overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[15.5px] font-semibold text-[var(--text)] truncate">编辑服务：{svc.label}</h3>
            <p className="text-xs text-[var(--muted)] mt-0.5 font-mono-code truncate">
              原始标识：{svc.id} · {svc.source_label}
              {svc.port_label ? ` · ${svc.port_label}` : ''}
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] hover:text-[var(--text)] grid place-items-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto overscroll-contain space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-2)] mb-1">显示名称</label>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={svc.name}
                className="w-full h-9 px-3 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none text-[13px] text-[var(--text)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-2)] mb-1">所属分组</label>
              <div className="relative" ref={groupMenuRef}>
                <button
                  type="button"
                  onClick={() => setGroupMenuOpen((v) => !v)}
                  className="w-full h-9 px-3 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] hover:border-[var(--border-strong)] focus:border-[var(--border-strong)] outline-none text-[13px] text-[var(--text)] flex items-center justify-between transition"
                >
                  <span>{group === 'infra' ? '基础设施' : '业务应用'}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[var(--muted)] shrink-0 transition-transform ${groupMenuOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {groupMenuOpen && (
                  <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-xl bg-[var(--surface)] border border-[var(--border-strong)] shadow-xl p-1">
                    {(
                      [
                        ['app', '业务应用'],
                        ['infra', '基础设施'],
                      ] as const
                    ).map(([val, text]) => {
                      const active = group === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => {
                            setGroup(val);
                            setGroupMenuOpen(false);
                          }}
                          className={`w-full px-3 py-2 rounded-lg text-[13px] flex items-center justify-between transition ${
                            active
                              ? 'bg-[#22c55e]/10 text-[var(--text)] font-semibold'
                              : 'text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                          }`}
                        >
                          <span>{text}</span>
                          {active && <Check className="w-3.5 h-3.5 text-[var(--accent-green)] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-2)] mb-1">
              自定义访问地址（留空则自动使用 Nginx 反代路径）
            </label>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={svc.route ? `自动匹配：${svc.route}` : '例如 https://your-host.tailnet.ts.net/...'}
              className="w-full h-9 px-3 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none font-mono-code text-xs text-[var(--text)]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-2)] mb-1">代码路径 / 备注显示</label>
            <input
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              placeholder="/home/user/repos/..."
              className="w-full h-9 px-3 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none font-mono-code text-xs text-[var(--text)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-2)] mb-1">重启提醒阈值（次）</label>
              <input
                type="number"
                min={1}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none text-[13px] text-[var(--text)] num"
              />
            </div>
            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-2)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isProtected}
                  onChange={(e) => setIsProtected(e.target.checked)}
                  className="accent-[#22c55e] w-3.5 h-3.5"
                />
                受保护（启停前弹窗二次确认）
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-2)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hidden}
                  onChange={(e) => setHidden(e.target.checked)}
                  className="accent-[#f59e0b] w-3.5 h-3.5"
                />
                在面板中隐藏此服务
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-2)] mb-1">自定义标签（支持多个，回车添加）</label>
            <div className="flex gap-1.5">
              <input
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTag();
                  }
                }}
                placeholder="例如：核心 / 工具 / 代理 / AI"
                className="flex-1 h-9 px-3 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none text-xs text-[var(--text)]"
              />
              <button
                type="button"
                onClick={addTag}
                className="h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-xs font-medium text-[var(--text)] shrink-0"
              >
                添加
              </button>
            </div>
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-[#38bdf8]/12 border border-[#38bdf8]/30 text-[var(--accent-blue)]"
                  >
                    {t}
                    <button
                      type="button"
                      onClick={() => setTags((prev) => prev.filter((x) => x !== t))}
                      className="hover:text-[var(--text)]"
                      aria-label={`移除标签 ${t}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-2)] mb-1">二次确认风险提示文案</label>
            <textarea
              rows={2}
              value={warning}
              onChange={(e) => setWarning(e.target.value)}
              placeholder="停止后可能影响哪些依赖服务..."
              className="w-full p-2.5 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none text-xs text-[var(--text)] resize-none"
            />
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
              {saving ? '保存中...' : '保存配置'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
