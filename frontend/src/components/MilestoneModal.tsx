import React, { useEffect, useState } from 'react';
import { Flag, X } from 'lucide-react';

interface MilestoneModalProps {
  open: boolean;
  llmConfigured: boolean;
  autoSummarizeDefault: boolean;
  headIsWip: boolean;
  onClose: () => void;
  onConfirm: (title: string, triggerSummary: boolean) => Promise<void>;
}

export const MilestoneModal: React.FC<MilestoneModalProps> = ({
  open,
  llmConfigured,
  autoSummarizeDefault,
  headIsWip,
  onClose,
  onConfirm,
}) => {
  const [title, setTitle] = useState('');
  const [triggerSummary, setTriggerSummary] = useState(autoSummarizeDefault);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setTriggerSummary(autoSummarizeDefault);
    }
  }, [open, autoSummarizeDefault]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onConfirm(title.trim(), llmConfigured && triggerSummary);
      setTitle('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-paper-border dark:border-night-border flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Flag className="w-4 h-4 text-paper-accent dark:text-night-accent" />
            <span>保存创作里程碑</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg text-paper-muted"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {headIsWip && (
            <div className="px-3 py-2 rounded-md bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px]">
              检测到上次切离分支留下的暂存节点（[wip]），保存里程碑时将自动吸收整理，保持主干历史干净。
            </div>
          )}

          <label className="block space-y-1.5">
            <span className="text-paper-muted">里程碑标题</span>
            <input
              autoFocus
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：第一场雨夜对峙定稿"
              className="w-full px-3 py-2 rounded-md border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg focus:outline-none focus:border-paper-accent"
            />
          </label>

          {llmConfigured && (
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={triggerSummary}
                onChange={(e) => setTriggerSummary(e.target.checked)}
              />
              <span>提交后后台异步生成一句中文摘要（git notes）</span>
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-md border border-paper-border dark:border-night-border"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 rounded-md bg-paper-accent dark:bg-night-accent text-white dark:text-night-bg font-medium hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? '保存中…' : '确认里程碑'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
