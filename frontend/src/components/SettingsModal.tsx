import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { StoryGitConfig } from '../types';

interface SettingsModalProps {
  open: boolean;
  config: StoryGitConfig | null;
  onClose: () => void;
  onSave: (cfg: StoryGitConfig) => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  config,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<StoryGitConfig | null>(config);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && config) {
      setDraft(JSON.parse(JSON.stringify(config)));
    }
  }, [open, config]);

  if (!open || !draft) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-paper-border dark:border-night-border flex items-center justify-between">
          <h2 className="text-sm font-semibold">StoryGit 本地配置（保存于 .storygit/config.json）</h2>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg text-paper-muted"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5 max-h-[75vh] overflow-y-auto text-xs">
          {/* LLM Section */}
          <section className="space-y-3">
            <h3 className="font-semibold text-paper-accent dark:text-night-accent">
              大模型外挂（可选，不填不影响离线写作）
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 block">
                <span className="text-paper-muted">协议类型</span>
                <select
                  value={draft.llm.provider}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      llm: {
                        ...draft.llm,
                        provider: e.target.value as 'openai' | 'gemini',
                        base_url:
                          e.target.value === 'gemini'
                            ? 'https://generativelanguage.googleapis.com'
                            : 'https://api.openai.com/v1',
                        model:
                          e.target.value === 'gemini'
                            ? 'gemini-2.0-flash'
                            : 'gpt-4o-mini',
                      },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg"
                >
                  <option value="openai">OpenAI 兼容（DeepSeek / Ollama / 中转）</option>
                  <option value="gemini">Google Gemini 原生 API</option>
                </select>
              </label>

              <label className="space-y-1 block">
                <span className="text-paper-muted">模型名称</span>
                <input
                  type="text"
                  value={draft.llm.model}
                  onChange={(e) =>
                    setDraft({ ...draft, llm: { ...draft.llm, model: e.target.value } })
                  }
                  placeholder="gpt-4o-mini / deepseek-chat / gemini-2.0-flash"
                  className="w-full px-2.5 py-1.5 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg"
                />
              </label>
            </div>

            <label className="space-y-1 block">
              <span className="text-paper-muted">API Key</span>
              <input
                type="password"
                value={draft.llm.api_key}
                onChange={(e) =>
                  setDraft({ ...draft, llm: { ...draft.llm, api_key: e.target.value } })
                }
                placeholder="sk-... 或 Gemini API Key（本地 Ollama 可留空）"
                className="w-full px-2.5 py-1.5 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg"
              />
            </label>

            <label className="space-y-1 block">
              <span className="text-paper-muted">Base URL</span>
              <input
                type="text"
                value={draft.llm.base_url}
                onChange={(e) =>
                  setDraft({ ...draft, llm: { ...draft.llm, base_url: e.target.value } })
                }
                placeholder="https://api.openai.com/v1"
                className="w-full px-2.5 py-1.5 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 block">
                <span className="text-paper-muted">代理地址（可选 HTTP/SOCKS5）</span>
                <input
                  type="text"
                  value={draft.llm.proxy}
                  onChange={(e) =>
                    setDraft({ ...draft, llm: { ...draft.llm, proxy: e.target.value } })
                  }
                  placeholder="http://127.0.0.1:7890"
                  className="w-full px-2.5 py-1.5 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-paper-muted">温度 (Temperature: {draft.llm.temperature})</span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.1}
                  value={draft.llm.temperature}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      llm: { ...draft.llm, temperature: Number(e.target.value) },
                    })
                  }
                  className="w-full mt-2"
                />
              </label>
            </div>

            <label className="flex items-center gap-2 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={draft.llm.auto_summarize}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    llm: { ...draft.llm, auto_summarize: e.target.checked },
                  })
                }
              />
              <span>保存里程碑后，后台异步生成中文摘要并挂载到 git notes</span>
            </label>
          </section>

          {/* Autosave Shadow Refs Section */}
          <section className="space-y-3 pt-3 border-t border-paper-border dark:border-night-border">
            <h3 className="font-semibold text-paper-accent dark:text-night-accent">
              影子快照引擎（refs/autosave/*）
            </h3>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.autosave.enabled}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    autosave: { ...draft.autosave, enabled: e.target.checked },
                  })
                }
              />
              <span>启用后台无感影子快照</span>
            </label>
            <div className="grid grid-cols-3 gap-3">
              <label className="space-y-1 block">
                <span className="text-paper-muted">停笔触发（秒）</span>
                <input
                  type="number"
                  min={15}
                  max={3600}
                  value={draft.autosave.idle_seconds}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      autosave: { ...draft.autosave, idle_seconds: Number(e.target.value) || 180 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-paper-muted">变动字数阈值</span>
                <input
                  type="number"
                  min={20}
                  max={10000}
                  value={draft.autosave.char_threshold}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      autosave: { ...draft.autosave, char_threshold: Number(e.target.value) || 200 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-paper-muted">快照保留天数</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={draft.autosave.retention_days}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      autosave: { ...draft.autosave, retention_days: Number(e.target.value) || 14 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg"
                />
              </label>
            </div>
          </section>

          <div className="flex justify-end gap-2 pt-3 border-t border-paper-border dark:border-night-border">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-md border border-paper-border dark:border-night-border hover:bg-paper-sidebar dark:hover:bg-night-bg"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 rounded-md bg-paper-accent dark:bg-night-accent text-white dark:text-night-bg font-medium hover:opacity-90 disabled:opacity-50"
            >
              {saving ? '保存中…' : '保存配置'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
