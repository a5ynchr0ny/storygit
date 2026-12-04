import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type {
  AutosaveEntry,
  DiffCompareTarget,
  FileData,
  GitGraph,
  GitStatus,
  PromptAction,
  StashEntry,
  StoryGitConfig,
  WorkspaceTree,
} from './types';
import { countProseWords } from './utils/wordCount';
import { TopBar } from './components/TopBar';
import { LeftSidebar } from './components/LeftSidebar';
import { MarkdownEditor } from './components/MarkdownEditor';
import { DiffCherryPickView } from './components/DiffCherryPickView';
import { RightSidebar } from './components/RightSidebar';
import { SettingsModal } from './components/SettingsModal';
import { MilestoneModal } from './components/MilestoneModal';

export const App: React.FC = () => {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('storygit-theme') === 'dark';
  });
  const [focusMode, setFocusMode] = useState(false);

  const [tree, setTree] = useState<WorkspaceTree | null>(null);
  const [gitStatus, setGitStatus] = useState<GitStatus | null>(null);
  const [gitGraph, setGitGraph] = useState<GitGraph | null>(null);
  const [autosaves, setAutosaves] = useState<AutosaveEntry[]>([]);
  const [stashes, setStashes] = useState<StashEntry[]>([]);
  const [prompts, setPrompts] = useState<PromptAction[]>([]);
  const [config, setConfig] = useState<StoryGitConfig | null>(null);

  // Active editor document state
  const [activeFile, setActiveFile] = useState<FileData | null>(null);
  const [editorBody, setEditorBody] = useState('');
  const [editorFm, setEditorFm] = useState<Record<string, unknown>>({});
  const [docEpoch, setDocEpoch] = useState(0);
  const [selectedText, setSelectedText] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');

  // Diff & Modals
  const [diffTarget, setDiffTarget] = useState<DiffCompareTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [milestoneOpen, setMilestoneOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'error' } | null>(null);

  const debounceTimer = useRef<number | null>(null);
  const latestPendingRef = useRef<{
    path: string;
    body: string;
    frontmatter: Record<string, unknown>;
    hasFrontmatter: boolean;
  } | null>(null);

  const notify = useCallback((msg: string, tone: 'info' | 'error' = 'info') => {
    setToast({ msg, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Apply dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('storygit-theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('storygit-theme', 'light');
    }
  }, [darkMode]);

  // Escape exits focus mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && focusMode) {
        setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusMode]);

  const refreshGitAndWorkspace = useCallback(async () => {
    const [wsTree, status, graph, stashList] = await Promise.all([
      api.getWorkspaceTree(),
      api.getGitStatus(),
      api.getGitGraph(100),
      api.getStashes(),
    ]);
    setTree(wsTree);
    setGitStatus(status);
    setGitGraph(graph);
    setStashes(stashList);
    try {
      const autoList = await api.getAutosaves(status.branch, 50);
      setAutosaves(autoList.entries);
    } catch {
      setAutosaves([]);
    }
    return wsTree;
  }, []);

  const flushPendingSave = useCallback(async () => {
    if (debounceTimer.current !== null) {
      window.clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
    const pending = latestPendingRef.current;
    if (!pending) return;
    latestPendingRef.current = null;
    setSaveState('saving');
    try {
      const res = await api.writeFile({
        path: pending.path,
        body: pending.body,
        frontmatter: pending.hasFrontmatter ? pending.frontmatter : undefined,
      });
      setSaveState('saved');
      setGitStatus((prev) =>
        prev
          ? {
              ...prev,
              is_dirty: true,
              pending_char_delta: res.pending_char_delta,
              dirty_files: prev.dirty_files.includes(pending.path)
                ? prev.dirty_files
                : [...prev.dirty_files, pending.path],
            }
          : prev,
      );
      if (res.autosave_triggered) {
        notify('已静默保存一份影子快照');
        const autoList = await api.getAutosaves(undefined, 50);
        setAutosaves(autoList.entries);
      }
    } catch (err) {
      setSaveState('dirty');
      notify((err as Error).message, 'error');
    }
  }, [notify]);

  const openFile = useCallback(
    async (path: string) => {
      await flushPendingSave();
      try {
        const data = await api.readFile(path);
        setActiveFile(data);
        setEditorBody(data.body);
        setEditorFm(data.frontmatter || {});
        setDocEpoch((n) => n + 1);
        setSelectedText('');
        setSaveState('saved');
        setDiffTarget(null);
      } catch (err) {
        notify((err as Error).message, 'error');
      }
    },
    [flushPendingSave, notify],
  );

  // Initial load
  useEffect(() => {
    (async () => {
      try {
        const [wsTree, cfg, promptList] = await Promise.all([
          refreshGitAndWorkspace(),
          api.getConfig(),
          api.getPrompts(),
        ]);
        setConfig(cfg);
        setPrompts(promptList);

        // Auto-open first scene if present
        const firstScene =
          wsTree.volumes[0]?.chapters[0]?.scenes[0]?.path ||
          wsTree.orphan_scenes[0]?.path;
        if (firstScene) {
          const data = await api.readFile(firstScene);
          setActiveFile(data);
          setEditorBody(data.body);
          setEditorFm(data.frontmatter || {});
          setDocEpoch((n) => n + 1);
        }
      } catch (err) {
        notify(`初始化加载失败: ${(err as Error).message}`, 'error');
      }
    })();
  }, [refreshGitAndWorkspace, notify]);

  // Trigger silent shadow autosave beacon before closing page
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (latestPendingRef.current) {
        // Best-effort flush via keepalive fetch
        const pending = latestPendingRef.current;
        fetch('/api/file', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({
            path: pending.path,
            body: pending.body,
            frontmatter: pending.hasFrontmatter ? pending.frontmatter : undefined,
          }),
        }).catch(() => {});
      }
      const blob = new Blob([JSON.stringify({ kind: 'auto' })], {
        type: 'application/json',
      });
      navigator.sendBeacon('/api/git/checkpoint', blob);
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  // Schedule 1.5s debounced disk write
  const scheduleSave = useCallback(
    (nextBody: string, nextFm: Record<string, unknown>) => {
      if (!activeFile) return;
      setSaveState('dirty');
      latestPendingRef.current = {
        path: activeFile.path,
        body: nextBody,
        frontmatter: nextFm,
        hasFrontmatter: activeFile.has_frontmatter,
      };
      if (debounceTimer.current !== null) {
        window.clearTimeout(debounceTimer.current);
      }
      debounceTimer.current = window.setTimeout(() => {
        flushPendingSave();
      }, 1500);
    },
    [activeFile, flushPendingSave],
  );

  const handleBodyChange = useCallback(
    (newBody: string) => {
      setEditorBody(newBody);
      scheduleSave(newBody, editorFm);
    },
    [editorFm, scheduleSave],
  );

  const handleFmChange = useCallback(
    (newFm: Record<string, unknown>) => {
      setEditorFm(newFm);
      scheduleSave(editorBody, newFm);
    },
    [editorBody, scheduleSave],
  );

  // Branch & Git operations
  const reloadActiveFileAfterGitOp = useCallback(async () => {
    const wsTree = await refreshGitAndWorkspace();
    if (activeFile) {
      try {
        const refreshed = await api.readFile(activeFile.path);
        setActiveFile(refreshed);
        setEditorBody(refreshed.body);
        setEditorFm(refreshed.frontmatter || {});
        setDocEpoch((n) => n + 1);
      } catch {
        const fallback = wsTree.volumes[0]?.chapters[0]?.scenes[0]?.path;
        if (fallback) {
          await openFile(fallback);
        } else {
          setActiveFile(null);
        }
      }
    }
  }, [activeFile, openFile, refreshGitAndWorkspace]);

  const handleSwitchBranch = async (name: string) => {
    await flushPendingSave();
    try {
      const res = await api.branchAction({ action: 'switch', name });
      await reloadActiveFileAfterGitOp();
      notify(
        res.wip_created
          ? `已自动暂存进度并切换到「${name}」`
          : `已切换到「${name}」`,
      );
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const handleCreateBranch = async (name: string) => {
    await flushPendingSave();
    try {
      await api.branchAction({ action: 'create', name });
      await reloadActiveFileAfterGitOp();
      notify(`已开启平行线「${name}」`);
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const handleArchiveBranch = async (name: string) => {
    await flushPendingSave();
    try {
      const res = await api.branchAction({ action: 'archive', name });
      await reloadActiveFileAfterGitOp();
      notify(`已软删除并归档至 ${String(res.archived_name)}`);
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const handleSaveMilestone = async (title: string, triggerSummary: boolean) => {
    await flushPendingSave();
    try {
      const res = await api.checkpoint({
        kind: 'milestone',
        message: title,
        trigger_summary: triggerSummary,
      });
      await refreshGitAndWorkspace();
      notify(res.skipped ? res.message : `已保存里程碑：${res.message}`);
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const handleOpenDiff = async (refA = 'HEAD', refB = 'WORKTREE', labelA?: string, labelB?: string) => {
    if (!activeFile) return;
    await flushPendingSave();
    try {
      const data = await api.getDiffContent(refA, refB, activeFile.path);
      setDiffTarget({
        mode: 'git',
        refA,
        refB,
        labelA: labelA || (refA === 'HEAD' ? '最新里程碑 (HEAD)' : refA),
        labelB: labelB || (refB === 'WORKTREE' ? '当前工作区' : refB),
        path: activeFile.path,
        contentA: data.content_a,
        contentB: data.content_b,
      });
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const handleMoveScene = async (
    volIdx: number,
    chIdx: number,
    scIdx: number,
    dir: -1 | 1,
  ) => {
    if (!tree) return;
    const volumesCopy = tree.volumes.map((v) => ({
      id: v.id,
      title: v.title,
      chapters: v.chapters.map((c) => ({
        id: c.id,
        title: c.title,
        scenes: c.scenes.map((s) => s.id),
      })),
    }));
    const list = volumesCopy[volIdx]?.chapters[chIdx]?.scenes;
    if (!list) return;
    const targetIdx = scIdx + dir;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const [moved] = list.splice(scIdx, 1);
    list.splice(targetIdx, 0, moved);
    try {
      const updated = await api.reorderManifest({ volumes: volumesCopy });
      setTree(updated);
      notify('已更新场次顺序（manifest.yaml）');
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const activeWordCount = countProseWords(editorBody);

  return (
    <div className="h-screen w-screen flex flex-col bg-paper-bg dark:bg-night-bg text-paper-ink dark:text-night-ink overflow-hidden">
      <TopBar
        bookTitle={tree?.title || 'StoryGit'}
        activeFilePath={activeFile?.path || null}
        activeWordCount={activeWordCount}
        totalWordCount={tree?.total_word_count || 0}
        saveState={saveState}
        gitStatus={gitStatus}
        branches={gitGraph?.branches || []}
        darkMode={darkMode}
        focusMode={focusMode}
        diffMode={diffTarget !== null}
        onToggleDark={() => setDarkMode((d) => !d)}
        onToggleFocus={() => setFocusMode((f) => !f)}
        onToggleDiff={() => {
          if (diffTarget) {
            setDiffTarget(null);
          } else {
            handleOpenDiff('HEAD', 'WORKTREE');
          }
        }}
        onOpenMilestone={() => setMilestoneOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onSwitchBranch={handleSwitchBranch}
        onCreateBranch={handleCreateBranch}
        onArchiveBranch={handleArchiveBranch}
      />

      {/* Main Three-Pane Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {!focusMode && (
          <LeftSidebar
            tree={tree}
            activePath={activeFile?.path || null}
            dirtyFiles={gitStatus?.dirty_files || []}
            onSelectFile={openFile}
            onCreateScene={async (title, volumeId, chapterId) => {
              const sc = await api.createScene({
                title,
                volume_id: volumeId,
                chapter_id: chapterId,
              });
              await refreshGitAndWorkspace();
              await openFile(sc.path);
              notify(`已创建场次「${sc.title}」`);
            }}
            onCreateChapter={async (title, volumeId) => {
              await api.createChapter({ title, volume_id: volumeId });
              await refreshGitAndWorkspace();
              notify(`已新增章节「${title}」`);
            }}
            onCreateWorldDoc={async (category, title) => {
              const doc = await api.createWorldDoc({ category, title });
              await refreshGitAndWorkspace();
              await openFile(doc.path);
              notify(`已创建设定卡「${doc.title}」`);
            }}
            onMoveScene={handleMoveScene}
          />
        )}

        {/* Center Pane: Editor OR Character-level Diff / Cherry-Pick View */}
        {diffTarget ? (
          <DiffCherryPickView
            target={diffTarget}
            branches={gitGraph?.branches || []}
            onChangeGitRefs={async (refA, refB) => {
              await handleOpenDiff(refA, refB);
            }}
            onApplyCherryPick={(mergedBody) => {
              let nextBody = mergedBody;
              if (
                diffTarget.mode === 'ai' &&
                diffTarget.originalSelection &&
                editorBody.includes(diffTarget.originalSelection)
              ) {
                nextBody = editorBody.replace(diffTarget.originalSelection, mergedBody);
              }
              setEditorBody(nextBody);
              scheduleSave(nextBody, editorFm);
              setDiffTarget(null);
              notify('已将勾选段落采纳回当前编辑器');
            }}
            onClose={() => setDiffTarget(null)}
          />
        ) : activeFile ? (
          <MarkdownEditor
            docKey={`${activeFile.path}:${docEpoch}`}
            body={editorBody}
            frontmatter={editorFm}
            hasFrontmatter={activeFile.has_frontmatter}
            darkMode={darkMode}
            onBodyChange={handleBodyChange}
            onFrontmatterChange={handleFmChange}
            onSelectionChange={setSelectedText}
            onImmediateSave={() => {
              flushPendingSave().then(() => notify('已落盘保存'));
            }}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-paper-muted dark:text-night-muted font-serif">
            在左侧选择或新建一个场次开始写作
          </div>
        )}

        {!focusMode && (
          <RightSidebar
            graph={gitGraph}
            autosaves={autosaves}
            stashes={stashes}
            prompts={prompts}
            config={config}
            activePath={activeFile?.path || null}
            selectedText={selectedText}
            onCompareCommit={async (commitHash, label) => {
              await handleOpenDiff(commitHash, 'WORKTREE', label, '当前工作区');
            }}
            onRetroBranch={async (baseCommit, newBranch) => {
              await flushPendingSave();
              try {
                const res = await api.retroBranch({
                  base_commit: baseCommit,
                  new_branch: newBranch,
                });
                await reloadActiveFileAfterGitOp();
                notify(
                  `已将后续改动剥离至「${res.new_branch}」，「${res.original_branch}」已回退至所选节点`,
                );
              } catch (err) {
                notify((err as Error).message, 'error');
              }
            }}
            onSquash={async (baseCommit, message) => {
              await flushPendingSave();
              try {
                await api.squashCommits({ base_commit: baseCommit, message });
                await refreshGitAndWorkspace();
                notify(`已压缩合并为里程碑「${message}」`);
              } catch (err) {
                notify((err as Error).message, 'error');
              }
            }}
            onSummarizeCommit={async (commitHash) => {
              try {
                const res = await api.summarizeCommit(commitHash, true);
                await refreshGitAndWorkspace();
                notify(res.note ? `摘要已挂载：${res.note}` : '未生成摘要');
              } catch (err) {
                notify((err as Error).message, 'error');
              }
            }}
            onTriggerAutosave={async () => {
              await flushPendingSave();
              const res = await api.checkpoint({ kind: 'auto' });
              await refreshGitAndWorkspace();
              notify(res.skipped ? res.message : `影子快照已记录：${res.message}`);
            }}
            onRestoreAutosave={async (commitHash, path) => {
              try {
                await api.restoreAutosave({ commit_hash: commitHash, path });
                await reloadActiveFileAfterGitOp();
                notify(path ? '已恢复该文件到所选草稿快照' : '已恢复整个工作区到所选快照');
              } catch (err) {
                notify((err as Error).message, 'error');
              }
            }}
            onCreateStash={async (note) => {
              await flushPendingSave();
              try {
                await api.createStash(note);
                await reloadActiveFileAfterGitOp();
                notify(`已暂存到灵感草稿箱：${note}`);
              } catch (err) {
                notify((err as Error).message, 'error');
              }
            }}
            onRestoreStash={async (index, pop) => {
              try {
                await api.restoreStash(index, pop);
                await reloadActiveFileAfterGitOp();
                notify(pop ? '已弹出恢复暂存内容' : '已应用暂存内容');
              } catch (err) {
                notify((err as Error).message, 'error');
              }
            }}
            onDropStash={async (index) => {
              try {
                await api.dropStash(index);
                await refreshGitAndWorkspace();
                notify('已移除暂存条目');
              } catch (err) {
                notify((err as Error).message, 'error');
              }
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onCompareAIResult={(aiText, actionName) => {
              if (!activeFile) return;
              setDiffTarget({
                mode: 'ai',
                labelA: selectedText ? '当前选中片段' : '当前原文',
                labelB: `AI 建议 · ${actionName}`,
                path: activeFile.path,
                contentA: selectedText || editorBody,
                contentB: aiText,
                originalSelection: selectedText || undefined,
              });
            }}
          />
        )}
      </div>

      {/* Modals */}
      <SettingsModal
        open={settingsOpen}
        config={config}
        onClose={() => setSettingsOpen(false)}
        onSave={async (nextCfg) => {
          const saved = await api.updateConfig(nextCfg);
          setConfig(saved);
          notify('本地配置已保存');
        }}
      />

      <MilestoneModal
        open={milestoneOpen}
        llmConfigured={!!config?.llm.is_configured}
        autoSummarizeDefault={!!config?.llm.auto_summarize}
        headIsWip={!!gitStatus?.head_is_wip}
        onClose={() => setMilestoneOpen(false)}
        onConfirm={handleSaveMilestone}
      />

      {/* Restrained Floating Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg shadow-lg text-xs font-medium border transition ${
            toast.tone === 'error'
              ? 'bg-red-600 text-white border-red-700'
              : 'bg-paper-ink text-paper-bg dark:bg-night-ink dark:text-night-bg border-black/10'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
};
