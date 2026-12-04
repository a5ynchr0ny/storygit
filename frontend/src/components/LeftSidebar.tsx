import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookText,
  ChevronDown,
  ChevronRight,
  FileText,
  FolderPlus,
  Globe2,
  Plus,
  Shield,
  StickyNote,
  Users,
} from 'lucide-react';
import type { SceneNode, WorkspaceTree } from '../types';

interface LeftSidebarProps {
  tree: WorkspaceTree | null;
  activePath: string | null;
  dirtyFiles: string[];
  onSelectFile: (path: string) => void;
  onCreateScene: (title: string, volumeId?: string, chapterId?: string) => Promise<void>;
  onCreateChapter: (title: string, volumeId?: string) => Promise<void>;
  onCreateWorldDoc: (category: 'characters' | 'factions' | 'notes', title: string) => Promise<void>;
  onMoveScene: (volumeIdx: number, chapterIdx: number, sceneIdx: number, direction: -1 | 1) => Promise<void>;
}

const STATUS_DOT: Record<string, { color: string; label: string }> = {
  draft: { color: 'bg-amber-400', label: '草稿' },
  revised: { color: 'bg-sky-500', label: '修订' },
  locked: { color: 'bg-emerald-500', label: '定稿' },
};

const WORLD_CATEGORY_META: Record<
  string,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  characters: { label: '角色档案', icon: Users },
  factions: { label: '势力与组织', icon: Shield },
  notes: { label: '伏笔与时间线', icon: StickyNote },
};

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  tree,
  activePath,
  dirtyFiles,
  onSelectFile,
  onCreateScene,
  onCreateChapter,
  onCreateWorldDoc,
  onMoveScene,
}) => {
  const [tab, setTab] = useState<'manuscript' | 'world'>('manuscript');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [addingSceneTarget, setAddingSceneTarget] = useState<{
    volumeId: string;
    chapterId: string;
  } | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [addingChapterVol, setAddingChapterVol] = useState<string | null>(null);
  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [addingWorldCat, setAddingWorldCat] = useState<
    'characters' | 'factions' | 'notes' | null
  >(null);
  const [newWorldTitle, setNewWorldTitle] = useState('');

  const dirtySet = new Set(dirtyFiles);

  const toggleCollapse = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderSceneItem = (
    scene: SceneNode,
    canReorder: boolean,
    reorderMeta?: { volIdx: number; chIdx: number; scIdx: number; total: number },
  ) => {
    const isActive = activePath === scene.path;
    const isDirty = dirtySet.has(scene.path);
    const st = STATUS_DOT[scene.status] || STATUS_DOT.draft;

    return (
      <div
        key={scene.path}
        className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-md cursor-pointer text-xs transition ${
          isActive
            ? 'bg-paper-accent/12 dark:bg-night-accent/15 text-paper-ink dark:text-night-ink font-medium'
            : 'hover:bg-paper-bg/80 dark:hover:bg-night-surface/60 text-paper-ink/85 dark:text-night-ink/85'
        }`}
        onClick={() => onSelectFile(scene.path)}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${st.color}`}
            title={`状态: ${st.label}`}
          />
          <span className="truncate">{scene.title}</span>
          {isDirty && (
            <span className="text-[10px] text-amber-600 dark:text-amber-400 shrink-0">●</span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {canReorder && reorderMeta && (
            <div className="hidden group-hover:flex items-center">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onMoveScene(
                    reorderMeta.volIdx,
                    reorderMeta.chIdx,
                    reorderMeta.scIdx,
                    -1,
                  );
                }}
                disabled={reorderMeta.scIdx === 0}
                className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-25"
                title="上移场次（仅调整 manifest.yaml）"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onMoveScene(
                    reorderMeta.volIdx,
                    reorderMeta.chIdx,
                    reorderMeta.scIdx,
                    1,
                  );
                }}
                disabled={reorderMeta.scIdx >= reorderMeta.total - 1}
                className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-25"
                title="下移场次（仅调整 manifest.yaml）"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
            </div>
          )}
          <span className="text-[10px] text-paper-muted dark:text-night-muted tabular-nums ml-1">
            {scene.word_count}
          </span>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-64 shrink-0 border-r border-paper-border dark:border-night-border bg-paper-sidebar dark:bg-night-sidebar flex flex-col select-none">
      {/* Mode tabs */}
      <div className="p-2 border-b border-paper-border dark:border-night-border flex gap-1">
        <button
          onClick={() => setTab('manuscript')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition ${
            tab === 'manuscript'
              ? 'bg-paper-surface dark:bg-night-surface shadow-sm text-paper-ink dark:text-night-ink'
              : 'text-paper-muted dark:text-night-muted hover:text-paper-ink dark:hover:text-night-ink'
          }`}
        >
          <BookText className="w-3.5 h-3.5" />
          <span>手稿大纲</span>
        </button>
        <button
          onClick={() => setTab('world')}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition ${
            tab === 'world'
              ? 'bg-paper-surface dark:bg-night-surface shadow-sm text-paper-ink dark:text-night-ink'
              : 'text-paper-muted dark:text-night-muted hover:text-paper-ink dark:hover:text-night-ink'
          }`}
        >
          <Globe2 className="w-3.5 h-3.5" />
          <span>世界观</span>
        </button>
      </div>

      {/* Tree Content */}
      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        {!tree && (
          <div className="text-xs text-paper-muted dark:text-night-muted p-3 text-center">
            正在读取工作区…
          </div>
        )}

        {tree && tab === 'manuscript' && (
          <>
            {tree.volumes.map((vol, volIdx) => {
              const volKey = `vol:${vol.id}`;
              const isVolCollapsed = collapsed[volKey];
              return (
                <div key={vol.id} className="space-y-1">
                  <div className="flex items-center justify-between px-1 py-1 text-[11px] font-semibold text-paper-muted dark:text-night-muted uppercase tracking-wide">
                    <button
                      onClick={() => toggleCollapse(volKey)}
                      className="flex items-center gap-1 truncate hover:text-paper-ink dark:hover:text-night-ink"
                    >
                      {isVolCollapsed ? (
                        <ChevronRight className="w-3 h-3 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate">{vol.title}</span>
                    </button>
                    <button
                      onClick={() => {
                        setAddingChapterVol(vol.id);
                        setNewChapterTitle('');
                      }}
                      className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10"
                      title="新建章节"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {addingChapterVol === vol.id && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newChapterTitle.trim()) return;
                        await onCreateChapter(newChapterTitle.trim(), vol.id);
                        setAddingChapterVol(null);
                      }}
                      className="px-1.5 pb-1 flex gap-1"
                    >
                      <input
                        autoFocus
                        value={newChapterTitle}
                        onChange={(e) => setNewChapterTitle(e.target.value)}
                        placeholder="输入章节名"
                        className="flex-1 text-xs px-2 py-1 rounded border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-bg focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="text-xs px-2 py-1 rounded bg-paper-accent text-white"
                      >
                        添加
                      </button>
                    </form>
                  )}

                  {!isVolCollapsed && (
                    <div className="space-y-2 pl-1">
                      {vol.chapters.map((ch, chIdx) => {
                        const chKey = `ch:${vol.id}:${ch.id}`;
                        const isChCollapsed = collapsed[chKey];
                        return (
                          <div key={ch.id} className="space-y-0.5">
                            <div className="flex items-center justify-between px-1.5 py-1 text-xs font-medium text-paper-ink/80 dark:text-night-ink/80">
                              <button
                                onClick={() => toggleCollapse(chKey)}
                                className="flex items-center gap-1 truncate"
                              >
                                {isChCollapsed ? (
                                  <ChevronRight className="w-3 h-3 opacity-60 shrink-0" />
                                ) : (
                                  <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
                                )}
                                <span className="truncate">{ch.title}</span>
                              </button>
                              <button
                                onClick={() => {
                                  setAddingSceneTarget({
                                    volumeId: vol.id,
                                    chapterId: ch.id,
                                  });
                                  setNewTitle('');
                                }}
                                className="p-0.5 rounded opacity-60 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10"
                                title="在此章下新建场次"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {!isChCollapsed && (
                              <div className="space-y-0.5 pl-2">
                                {ch.scenes.map((sc, scIdx) =>
                                  renderSceneItem(sc, true, {
                                    volIdx,
                                    chIdx,
                                    scIdx,
                                    total: ch.scenes.length,
                                  }),
                                )}

                                {addingSceneTarget?.volumeId === vol.id &&
                                  addingSceneTarget?.chapterId === ch.id && (
                                    <form
                                      onSubmit={async (e) => {
                                        e.preventDefault();
                                        if (!newTitle.trim()) return;
                                        await onCreateScene(
                                          newTitle.trim(),
                                          vol.id,
                                          ch.id,
                                        );
                                        setAddingSceneTarget(null);
                                      }}
                                      className="pt-1 flex gap-1"
                                    >
                                      <input
                                        autoFocus
                                        value={newTitle}
                                        onChange={(e) => setNewTitle(e.target.value)}
                                        placeholder="新场次标题"
                                        onKeyDown={(e) => {
                                          if (e.key === 'Escape') setAddingSceneTarget(null);
                                        }}
                                        className="flex-1 text-xs px-2 py-1 rounded border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-bg focus:outline-none"
                                      />
                                      <button
                                        type="submit"
                                        className="text-xs px-2 py-1 rounded bg-paper-accent text-white"
                                      >
                                        确定
                                      </button>
                                    </form>
                                  )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {tree.orphan_scenes.length > 0 && (
              <div className="pt-2 border-t border-paper-border dark:border-night-border space-y-1">
                <div className="px-1 text-[11px] font-medium text-paper-muted dark:text-night-muted">
                  未编排场次 (scenes/)
                </div>
                {tree.orphan_scenes.map((sc) => renderSceneItem(sc, false))}
              </div>
            )}
          </>
        )}

        {tree && tab === 'world' && (
          <div className="space-y-3">
            {(['characters', 'factions', 'notes'] as const).map((cat) => {
              const meta = WORLD_CATEGORY_META[cat];
              const Icon = meta.icon;
              const items = tree.world[cat] || [];
              return (
                <div key={cat} className="space-y-1">
                  <div className="flex items-center justify-between px-1.5 py-1 text-xs font-medium text-paper-muted dark:text-night-muted">
                    <span className="flex items-center gap-1.5">
                      <Icon className="w-3.5 h-3.5" />
                      <span>{meta.label}</span>
                    </span>
                    <button
                      onClick={() => {
                        setAddingWorldCat(cat);
                        setNewWorldTitle('');
                      }}
                      className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10"
                      title={`新建${meta.label}`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {addingWorldCat === cat && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newWorldTitle.trim()) return;
                        await onCreateWorldDoc(cat, newWorldTitle.trim());
                        setAddingWorldCat(null);
                      }}
                      className="px-1.5 pb-1 flex gap-1"
                    >
                      <input
                        autoFocus
                        value={newWorldTitle}
                        onChange={(e) => setNewWorldTitle(e.target.value)}
                        placeholder={`输入${meta.label}名称`}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setAddingWorldCat(null);
                        }}
                        className="flex-1 text-xs px-2 py-1 rounded border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-bg focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="text-xs px-2 py-1 rounded bg-paper-accent text-white"
                      >
                        新建
                      </button>
                    </form>
                  )}

                  <div className="space-y-0.5 pl-1">
                    {items.length === 0 ? (
                      <div className="px-2 py-1 text-[11px] text-paper-muted/70 dark:text-night-muted/70">
                        暂无条目
                      </div>
                    ) : (
                      items.map((doc) => {
                        const isActive = activePath === doc.path;
                        return (
                          <div
                            key={doc.path}
                            onClick={() => onSelectFile(doc.path)}
                            className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-md cursor-pointer text-xs transition ${
                              isActive
                                ? 'bg-paper-accent/12 dark:bg-night-accent/15 font-medium'
                                : 'hover:bg-paper-bg/80 dark:hover:bg-night-surface/60'
                            }`}
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <FileText className="w-3 h-3 opacity-60 shrink-0" />
                              <span className="truncate">{doc.title}</span>
                            </span>
                            {dirtySet.has(doc.path) && (
                              <span className="text-[10px] text-amber-500">●</span>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer legend */}
      <div className="px-3 py-2 border-t border-paper-border dark:border-night-border text-[11px] text-paper-muted dark:text-night-muted flex items-center justify-between">
        <span className="truncate" title={tree?.repo_path}>
          {tree?.repo_name || '本地仓库'}
        </span>
        <span>随分支同步</span>
      </div>
    </aside>
  );
};
