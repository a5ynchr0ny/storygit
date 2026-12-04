import React, { useRef, useState } from 'react';
import {
  Archive,
  Camera,
  Copy,
  GitBranch,
  GitCommit,
  GitCompare,
  History,
  Layers,
  Loader2,
  RotateCcw,
  Shield,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  AutosaveEntry,
  GitGraph,
  GraphCommitNode,
  PromptAction,
  StashEntry,
  StoryGitConfig,
} from '../types';
import { api } from '../api';
import { formatRelativeTime } from '../utils/wordCount';

interface RightSidebarProps {
  graph: GitGraph | null;
  autosaves: AutosaveEntry[];
  stashes: StashEntry[];
  prompts: PromptAction[];
  config: StoryGitConfig | null;
  activePath: string | null;
  selectedText: string;
  onCompareCommit: (commitHash: string, label: string) => Promise<void>;
  onRetroBranch: (baseCommit: string, newBranch: string) => Promise<void>;
  onSquash: (baseCommit: string, message: string) => Promise<void>;
  onSummarizeCommit: (commitHash: string) => Promise<void>;
  onTriggerAutosave: () => Promise<void>;
  onRestoreAutosave: (commitHash: string, path?: string) => Promise<void>;
  onCreateStash: (note: string) => Promise<void>;
  onRestoreStash: (index: number, pop: boolean) => Promise<void>;
  onDropStash: (index: number) => Promise<void>;
  onOpenSettings: () => void;
  onCompareAIResult: (aiText: string, actionName: string) => void;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  graph,
  autosaves,
  stashes,
  prompts,
  config,
  activePath,
  selectedText,
  onCompareCommit,
  onRetroBranch,
  onSquash,
  onSummarizeCommit,
  onTriggerAutosave,
  onRestoreAutosave,
  onCreateStash,
  onRestoreStash,
  onDropStash,
  onOpenSettings,
  onCompareAIResult,
}) => {
  const [tab, setTab] = useState<'timeline' | 'autosaves' | 'stashes' | 'ai'>('timeline');
  const [showWip, setShowWip] = useState(true);
  const [summarizingHash, setSummarizingHash] = useState<string | null>(null);
  const [stashNote, setStashNote] = useState('');

  // LLM Streaming state
  const [customInstruction, setCustomInstruction] = useState('');
  const [aiRunning, setAiRunning] = useState(false);
  const [aiActionName, setAiActionName] = useState('');
  const [aiOutput, setAiOutput] = useState('');
  const [aiMatchedWorld, setAiMatchedWorld] = useState<
    { title: string; path: string; category: string }[]
  >([]);
  const [aiError, setAiError] = useState('');
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const visibleCommits = (graph?.commits || []).filter((c) =>
    showWip ? true : c.kind !== 'wip',
  );

  // Assign lane colors for simplified SVG DAG rail
  const laneColors = ['#8B5A2B', '#2E7D6F', '#5C6BC0', '#C06C84', '#6D8B3A'];
  const commitLanes = new Map<string, number>();
  visibleCommits.forEach((c, idx) => {
    const hasMain = c.refs.some((r) => r.includes('main'));
    if (hasMain) {
      commitLanes.set(c.hash, 0);
    } else if (c.refs.length > 0) {
      commitLanes.set(c.hash, (idx % 3) + 1);
    } else {
      commitLanes.set(c.hash, 0);
    }
  });

  const handleRetroClick = async (commit: GraphCommitNode) => {
    const name = window.prompt(
      `事后开分支：将「${commit.short_hash}」之后的改动剥离为新平行线，并将当前分支回退到该节点。\n请输入新平行线名称（自动加 if/ 前缀）：`,
      '新剧情线',
    );
    if (!name || !name.trim()) return;
    await onRetroBranch(commit.hash, name.trim());
  };

  const handleSquashClick = async (commit: GraphCommitNode) => {
    const title = window.prompt(
      `历史压缩：将「${commit.short_hash}」之后直到当前顶端的所有提交合并为单个里程碑。\n请输入新里程碑标题：`,
      '阶段整理定稿',
    );
    if (!title || !title.trim()) return;
    await onSquash(commit.hash, title.trim());
  };

  const handleRunAI = async (action: PromptAction) => {
    if (!activePath) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setAiRunning(true);
    setAiActionName(action.name);
    setAiOutput('');
    setAiMatchedWorld([]);
    setAiError('');

    try {
      await api.streamLLMAction(
        {
          action_id: action.id,
          path: activePath,
          selected_text: selectedText,
          custom_instruction: customInstruction,
        },
        {
          onMeta: (meta) => {
            setAiActionName(meta.action_name);
            setAiMatchedWorld(meta.matched_world || []);
          },
          onToken: (token) => {
            setAiOutput((prev) => prev + token);
          },
          onDone: () => {
            setAiRunning(false);
          },
          onError: (msg) => {
            setAiError(msg);
            setAiRunning(false);
          },
        },
        ctrl.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setAiError((err as Error).message || 'AI 请求中断');
      }
      setAiRunning(false);
    }
  };

  return (
    <aside className="w-80 shrink-0 border-l border-paper-border dark:border-night-border bg-paper-sidebar dark:bg-night-sidebar flex flex-col select-none">
      {/* Tabs */}
      <div className="p-2 border-b border-paper-border dark:border-night-border grid grid-cols-4 gap-1 text-[11px]">
        {[
          { id: 'timeline' as const, label: '时间线', icon: GitCommit },
          { id: 'autosaves' as const, label: '草稿箱', icon: History },
          { id: 'stashes' as const, label: '灵感暂存', icon: Archive },
          { id: 'ai' as const, label: 'AI 助手', icon: Sparkles },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-md font-medium transition ${
                active
                  ? 'bg-paper-surface dark:bg-night-surface shadow-sm text-paper-accent dark:text-night-accent'
                  : 'text-paper-muted dark:text-night-muted hover:text-paper-ink dark:hover:text-night-ink'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* 1. Timeline / DAG */}
        {tab === 'timeline' && (
          <>
            <div className="flex items-center justify-between text-[11px] text-paper-muted dark:text-night-muted">
              <span>主干里程碑历史（影子快照不污染此处）</span>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showWip}
                  onChange={(e) => setShowWip(e.target.checked)}
                />
                <span>显示暂存</span>
              </label>
            </div>

            {visibleCommits.length === 0 ? (
              <div className="text-xs text-paper-muted text-center py-8">
                尚无里程碑记录
              </div>
            ) : (
              <div className="space-y-2">
                {visibleCommits.map((c, idx) => {
                  const lane = commitLanes.get(c.hash) ?? 0;
                  const color = laneColors[lane % laneColors.length];
                  const isHead = c.hash === graph?.head_hash;
                  const cleanMsg = c.message.replace(/^\[(milestone|wip|auto)\]\s*/, '');

                  return (
                    <div
                      key={c.hash}
                      className="flex gap-2 group"
                    >
                      {/* Mini SVG DAG node rail */}
                      <div className="w-5 shrink-0 flex flex-col items-center pt-1">
                        <svg width="16" height="16" viewBox="0 0 16 16">
                          <circle
                            cx="8"
                            cy="8"
                            r={isHead ? 5 : 4}
                            fill={c.kind === 'wip' ? 'transparent' : color}
                            stroke={color}
                            strokeWidth="2"
                          />
                        </svg>
                        {idx < visibleCommits.length - 1 && (
                          <div className="w-px flex-1 bg-paper-border dark:bg-night-border my-0.5" />
                        )}
                      </div>

                      {/* Commit Card */}
                      <div
                        className={`flex-1 min-w-0 rounded-lg border p-2.5 text-xs transition ${
                          isHead
                            ? 'border-paper-accent/50 dark:border-night-accent/50 bg-paper-surface dark:bg-night-surface'
                            : 'border-paper-border/80 dark:border-night-border/80 bg-paper-surface/70 dark:bg-night-surface/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <div className="flex items-center gap-1 flex-wrap min-w-0">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                c.kind === 'milestone'
                                  ? 'bg-paper-accent/15 text-paper-accent dark:text-night-accent'
                                  : c.kind === 'wip'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-black/5 dark:bg-white/10 text-paper-muted'
                              }`}
                            >
                              {c.kind === 'milestone'
                                ? '里程碑'
                                : c.kind === 'wip'
                                ? '切离暂存'
                                : '节点'}
                            </span>
                            {c.refs.map((r) => (
                              <span
                                key={r}
                                className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono truncate max-w-[110px]"
                              >
                                {r.replace('HEAD -> ', '')}
                              </span>
                            ))}
                          </div>
                          <span className="text-[10px] text-paper-muted shrink-0">
                            {formatRelativeTime(c.timestamp)}
                          </span>
                        </div>

                        <div className="font-medium text-paper-ink dark:text-night-ink break-words">
                          {cleanMsg}
                        </div>

                        {c.note && (
                          <div className="mt-1.5 px-2 py-1 rounded bg-paper-bg dark:bg-night-bg text-[11px] text-paper-muted dark:text-night-muted border-l-2 border-paper-accent/60">
                            {c.note}
                          </div>
                        )}

                        <div className="mt-2 pt-1.5 border-t border-paper-border/50 dark:border-night-border/50 flex items-center justify-between gap-1 text-[11px]">
                          <span className="font-mono text-[10px] text-paper-muted">
                            {c.short_hash}
                          </span>
                          <div className="flex items-center gap-1">
                            {activePath && (
                              <button
                                onClick={() =>
                                  onCompareCommit(c.hash, `${c.short_hash} ${cleanMsg}`)
                                }
                                className="px-1.5 py-0.5 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg text-paper-muted hover:text-paper-ink dark:hover:text-night-ink"
                                title="与当前编辑器正文进行字符级对比"
                              >
                                对比
                              </button>
                            )}
                            {!isHead && (
                              <>
                                <button
                                  onClick={() => handleRetroClick(c)}
                                  className="px-1.5 py-0.5 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg text-paper-muted hover:text-paper-accent"
                                  title="事后开分支：将此节点之后的改动剥离为新平行线"
                                >
                                  <GitBranch className="w-3 h-3 inline mr-0.5" />
                                  分叉
                                </button>
                                <button
                                  onClick={() => handleSquashClick(c)}
                                  className="px-1.5 py-0.5 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg text-paper-muted hover:text-paper-ink"
                                  title="将此节点之后的提交压缩为单个里程碑"
                                >
                                  <Layers className="w-3 h-3 inline mr-0.5" />
                                  压缩
                                </button>
                              </>
                            )}
                            {config?.llm.is_configured && (
                              <button
                                disabled={summarizingHash === c.hash}
                                onClick={async () => {
                                  setSummarizingHash(c.hash);
                                  try {
                                    await onSummarizeCommit(c.hash);
                                  } finally {
                                    setSummarizingHash(null);
                                  }
                                }}
                                className="p-1 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg text-paper-muted hover:text-paper-accent disabled:opacity-40"
                                title="生成 AI 中文摘要（写入 git notes，不改写哈希）"
                              >
                                {summarizingHash === c.hash ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* 2. Shadow Autosaves Drawer */}
        {tab === 'autosaves' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] text-paper-muted dark:text-night-muted">
                影子链 <span className="font-mono">refs/autosave/{graph?.current_branch || 'main'}</span>
              </div>
              <button
                onClick={onTriggerAutosave}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface hover:border-paper-accent"
              >
                <Camera className="w-3 h-3" />
                <span>立即快照</span>
              </button>
            </div>

            {autosaves.length === 0 ? (
              <div className="text-xs text-paper-muted text-center py-8 px-3 leading-relaxed">
                当前分支尚无静默影子快照。
                <br />
                停笔满 3 分钟或净变动达 200 字后将自动记录，绝不污染主分支历史。
              </div>
            ) : (
              <div className="space-y-2">
                {autosaves.map((snap) => (
                  <div
                    key={snap.hash}
                    className="rounded-lg border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface p-2.5 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] text-paper-muted">
                        {snap.short_hash}
                      </span>
                      <span className="text-[10px] text-paper-muted">
                        {formatRelativeTime(snap.timestamp)}
                      </span>
                    </div>
                    <div className="text-paper-ink dark:text-night-ink font-medium break-words">
                      {snap.message.replace(/^\[auto\]\s*/, '')}
                    </div>
                    <div className="flex items-center gap-1.5 pt-1 border-t border-paper-border/50 dark:border-night-border/50 text-[11px]">
                      {activePath && (
                        <>
                          <button
                            onClick={() =>
                              onCompareCommit(snap.hash, `草稿快照 ${snap.short_hash}`)
                            }
                            className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg"
                          >
                            <GitCompare className="w-3 h-3" />
                            <span>对比</span>
                          </button>
                          <button
                            onClick={() => onRestoreAutosave(snap.hash, activePath)}
                            className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg text-paper-accent dark:text-night-accent"
                            title="仅恢复当前打开文件（不移动 HEAD）"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>恢复当前文件</span>
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => {
                          if (window.confirm('确认将整个工作区文件恢复到此快照版本？（不移动 HEAD）')) {
                            onRestoreAutosave(snap.hash);
                          }
                        }}
                        className="ml-auto px-1.5 py-0.5 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg text-paper-muted"
                      >
                        全量恢复
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3. Stashes (灵感草稿箱) */}
        {tab === 'stashes' && (
          <div className="space-y-3">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await onCreateStash(stashNote.trim() || '临时灵感暂存');
                setStashNote('');
              }}
              className="space-y-1.5"
            >
              <input
                type="text"
                value={stashNote}
                onChange={(e) => setStashNote(e.target.value)}
                placeholder="为当前未提交改动写一句中文备注…"
                className="w-full text-xs px-2.5 py-1.5 rounded-md border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-bg focus:outline-none focus:border-paper-accent"
              />
              <button
                type="submit"
                className="w-full py-1.5 rounded-md text-xs font-medium bg-paper-accent dark:bg-night-accent text-white dark:text-night-bg hover:opacity-90"
              >
                一键暂存当前未提交改动
              </button>
            </form>

            {stashes.length === 0 ? (
              <div className="text-xs text-paper-muted text-center py-6">
                灵感暂存箱为空
              </div>
            ) : (
              <div className="space-y-2">
                {stashes.map((st) => (
                  <div
                    key={st.ref}
                    className="rounded-lg border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface p-2.5 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[10px] text-paper-muted">
                      <span className="font-mono">{st.ref}</span>
                      <span>{formatRelativeTime(st.timestamp)}</span>
                    </div>
                    <div className="font-medium break-words">{st.message}</div>
                    <div className="flex items-center gap-1.5 pt-1 border-t border-paper-border/50 dark:border-night-border/50 text-[11px]">
                      <button
                        onClick={() => onRestoreStash(st.index, false)}
                        className="px-2 py-0.5 rounded bg-paper-sidebar dark:bg-night-bg hover:text-paper-accent"
                      >
                        应用保留
                      </button>
                      <button
                        onClick={() => onRestoreStash(st.index, true)}
                        className="px-2 py-0.5 rounded bg-paper-sidebar dark:bg-night-bg hover:text-paper-accent"
                      >
                        弹出恢复
                      </button>
                      <button
                        onClick={() => {
                          if (window.confirm(`确认删除暂存「${st.message}」？`)) {
                            onDropStash(st.index);
                          }
                        }}
                        className="ml-auto p-1 rounded hover:bg-red-500/10 text-paper-muted hover:text-red-500"
                        title="删除暂存"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 4. LLM Extension Hooks */}
        {tab === 'ai' && (
          <div className="space-y-3">
            {!config?.llm.is_configured && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs space-y-2">
                <div className="font-medium text-amber-800 dark:text-amber-300">
                  AI 扩展尚未配置（离线写作不受影响）
                </div>
                <p className="text-[11px] text-paper-muted dark:text-night-muted leading-relaxed">
                  StoryGit 支持 OpenAI 兼容协议（DeepSeek / Ollama / 中转）与原生 Gemini API，绝不自动覆盖你的正文。
                </p>
                <button
                  onClick={onOpenSettings}
                  className="px-2.5 py-1 rounded bg-paper-accent dark:bg-night-accent text-white dark:text-night-bg text-[11px] font-medium"
                >
                  前往配置模型
                </button>
              </div>
            )}

            <div className="text-[11px] text-paper-muted dark:text-night-muted bg-paper-surface/70 dark:bg-night-surface/50 rounded-md px-2.5 py-1.5 border border-paper-border/60 dark:border-night-border/60">
              {selectedText
                ? `已选中 ${selectedText.length} 字符（仅分析选区）`
                : activePath
                ? '未选中片段（将分析当前整场正文）'
                : '请先打开一个场景文件'}
            </div>

            <textarea
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              rows={2}
              placeholder="可选：补充临时要求（例如：保持冷静克制语调）…"
              className="w-full text-xs p-2 rounded-md border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-bg focus:outline-none focus:border-paper-accent resize-none"
            />

            <div className="space-y-1.5">
              {prompts.map((action) => (
                <button
                  key={action.id}
                  disabled={!activePath || aiRunning || !config?.llm.is_configured}
                  onClick={() => handleRunAI(action)}
                  className="w-full text-left p-2.5 rounded-lg border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface hover:border-paper-accent/60 dark:hover:border-night-accent/60 disabled:opacity-45 transition"
                >
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span className="flex items-center gap-1.5">
                      {action.id === 'consistency_check' ? (
                        <Shield className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 text-paper-accent dark:text-night-accent" />
                      )}
                      <span>{action.name}</span>
                    </span>
                    {!action.builtin && (
                      <span className="text-[10px] font-mono text-paper-muted">YAML</span>
                    )}
                  </div>
                  {action.description && (
                    <p className="mt-1 text-[11px] text-paper-muted dark:text-night-muted line-clamp-2">
                      {action.description}
                    </p>
                  )}
                </button>
              ))}
            </div>

            {aiError && (
              <div className="rounded-md border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-700 dark:text-red-300">
                {aiError}
              </div>
            )}

            {(aiRunning || aiOutput) && (
              <div className="rounded-lg border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium flex items-center gap-1.5">
                    {aiRunning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{aiActionName || 'AI 输出'}</span>
                  </span>
                  {aiRunning && (
                    <button
                      onClick={() => abortRef.current?.abort()}
                      className="flex items-center gap-1 text-[11px] text-red-600 hover:underline"
                    >
                      <Square className="w-3 h-3" />
                      <span>停止</span>
                    </button>
                  )}
                </div>

                {aiMatchedWorld.length > 0 && (
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    <span className="text-paper-muted">命中设定：</span>
                    {aiMatchedWorld.map((w) => (
                      <span
                        key={w.path}
                        className="px-1.5 py-0.5 rounded bg-paper-sidebar dark:bg-night-bg text-paper-ink/80 dark:text-night-ink/80"
                      >
                        {w.title}
                      </span>
                    ))}
                  </div>
                )}

                <div className="text-xs leading-relaxed whitespace-pre-wrap break-words max-h-72 overflow-y-auto font-serif select-text text-paper-ink dark:text-night-ink border-t border-paper-border/50 dark:border-night-border/50 pt-2">
                  {aiOutput || '正在思考…'}
                </div>

                {!aiRunning && aiOutput && (
                  <div className="flex items-center gap-2 pt-2 border-t border-paper-border/50 dark:border-night-border/50 text-xs">
                    <button
                      onClick={async () => {
                        await navigator.clipboard.writeText(aiOutput);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded border border-paper-border dark:border-night-border hover:bg-paper-sidebar dark:hover:bg-night-bg"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copied ? '已复制' : '复制'}</span>
                    </button>
                    <button
                      onClick={() => onCompareAIResult(aiOutput, aiActionName)}
                      className="flex-1 flex items-center justify-center gap-1 px-2.5 py-1 rounded bg-paper-accent dark:bg-night-accent text-white dark:text-night-bg font-medium hover:opacity-90"
                    >
                      <GitCompare className="w-3 h-3" />
                      <span>进入对比视图采纳</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
