import React, { useEffect, useState } from 'react';
import { Save, X } from 'lucide-react';
import { fetchOverrides, saveOverrides } from '../api';

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved: (msg: string) => void;
}

export const SettingsModal: React.FC<Props> = ({ open, onClose, onSaved }) => {
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    fetchOverrides()
      .then(setContent)
      .catch((e) => setErr(e.message));
  }, [open]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    setErr(null);
    try {
      const res = await saveOverrides(content);
      onSaved(res.message);
      onClose();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[3px] flex items-center justify-center p-4">
      <div className="w-[min(680px,96vw)] max-h-[88vh] bg-[var(--surface)] border border-[var(--border-strong)] rounded-2xl flex flex-col shadow-2xl overflow-hidden overscroll-contain">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <div>
            <h3 className="text-[15px] font-semibold text-[var(--text)]">overrides.yaml 配置覆写</h3>
            <p className="text-xs text-[var(--muted)]">修改中文显示名、分组、重启告警阈值或隐藏不关心的服务</p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--btn-hover)] text-[var(--text-2)] grid place-items-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 flex-1 flex flex-col gap-2 overflow-hidden">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            spellCheck={false}
            className="w-full flex-1 min-h-[340px] rounded-xl bg-[var(--input-bg)] border border-[var(--border)] focus:border-[var(--border-strong)] outline-none p-3.5 font-mono-code text-xs leading-relaxed text-[var(--text-2)]"
          />
          {err && <div className="text-xs text-[var(--accent-red)] bg-[#f87171]/10 border border-[#f87171]/30 rounded-lg px-3 py-2">{err}</div>}
        </div>
        <div className="px-5 py-3 border-t border-[var(--border)] flex justify-end gap-2 bg-[var(--surface-2)]">
          <button
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-2)] text-xs font-medium"
          >
            取消
          </button>
          <button
            disabled={saving}
            onClick={handleSave}
            className="h-9 px-4 rounded-lg border border-[#22c55e] bg-[#1ea853] hover:bg-[#25ba5e] disabled:opacity-50 text-[#07130b] text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? '保存中...' : '保存并重扫'}
          </button>
        </div>
      </div>
    </div>
  );
};
