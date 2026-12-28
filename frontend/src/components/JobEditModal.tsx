import React, { useEffect, useState } from 'react';
import { RotateCcw, Save, X } from 'lucide-react';
import type { JobOverridePatch } from '../api';
import type { JobItem } from '../types';

interface Props {
  job: JobItem | null;
  onClose: () => void;
  onSave: (job: JobItem, updates: JobOverridePatch) => Promise<void>;
}

export const JobEditModal: React.FC<Props> = ({ job, onClose, onSave }) => {
  const [label, setLabel] = useState('');
  const [description, setDescription] = useState('');
  const [hidden, setHidden] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!job) return;
    setLabel(job.name);
    setDescription(job.description || '');
    setHidden(false);
  }, [job]);

  if (!job) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(job, {
        label: label.trim(),
        description: description.trim(),
        hidden,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await onSave(job, { reset: true });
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
        className="w-[min(460px,96vw)] bg-[var(--surface)] border border-[var(--border-strong)] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[var(--text)] truncate">编辑定时任务：{job.name}</h3>
            <p className="text-xs text-[var(--muted)] mt-0.5 font-mono-code truncate">
              标识：{job.id} · {job.type_label}
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] grid place-items-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-[var(--text-2)] mb-1">显示名称</label>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none text-[13px] text-[var(--text)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-2)] mb-1">任务说明</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="例如：每天凌晨备份 MySQL 与 PostgreSQL"
              className="w-full p-2.5 rounded-lg bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none text-xs text-[var(--text)] resize-none"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[var(--text-2)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={hidden}
              onChange={(e) => setHidden(e.target.checked)}
              className="accent-[#f59e0b] w-3.5 h-3.5"
            />
            在面板中隐藏此任务
          </label>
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
