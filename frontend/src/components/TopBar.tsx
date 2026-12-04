import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  Check,
  ChevronDown,
  Download,
  Flag,
  GitBranch,
  GitCompare,
  Maximize2,
  Minimize2,
  Moon,
  Plus,
  Settings,
  Sun,
} from 'lucide-react';
import type { BranchInfo, GitStatus } from '../types';
import { api } from '../api';

interface TopBarProps {
  bookTitle: string;
  activeFilePath: string | null;
  activeWordCount: number;
  totalWordCount: number;
  saveState: 'saved' | 'saving' | 'dirty';
  gitStatus: GitStatus | null;
  branches: BranchInfo[];
  darkMode: boolean;
  focusMode: boolean;
  diffMode: boolean;
  onToggleDark: () => void;
  onToggleFocus: () => void;
  onToggleDiff: () => void;
  onOpenMilestone: () => void;
  onOpenSettings: () => void;
  onSwitchBranch: (name: string) => Promise<void>;
  onCreateBranch: (name: string) => Promise<void>;
  onArchiveBranch: (name: string) => Promise<void>;
}

export const TopBar: React.FC<TopBarProps> = ({
  bookTitle,
  activeFilePath,
  activeWordCount,
  totalWordCount,
  saveState,
  gitStatus,
  branches,
  darkMode,
  focusMode,
  diffMode,
  onToggleDark,
  onToggleFocus,
  onToggleDiff,
  onOpenMilestone,
  onOpenSettings,
  onSwitchBranch,
  onCreateBranch,
  onArchiveBranch,
}) => {
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [creatingBranch, setCreatingBranch] = useState(false);

  const branchMenuRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (branchMenuRef.current && !branchMenuRef.current.contains(e.target as Node)) {
        setBranchMenuOpen(false);
      }
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const currentBranch = gitStatus?.branch || 'main';
  const branchDisplay =
    currentBranch === 'main' ? '主线 · main' : `平行线 · ${currentBranch}`;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newBranchName.trim();
    if (!raw) return;
    const finalName = raw.includes('/') ? raw : `if/${raw}`;
    setCreatingBranch(true);
    try {
      await onCreateBranch(finalName);
      setNewBranchName('');
      setBranchMenuOpen(false);
    } finally {
      setCreatingBranch(false);
    }
  };

  return (
    <header className="h-12 shrink-0 border-b border-paper-border dark:border-night-border bg-paper-surface/90 dark:bg-night-surface/90 backdrop-blur px-3 flex items-center justify-between gap-3 select-none z-20">
      {/* Left: Brand & Branch Switcher */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-1.5 text-paper-accent dark:text-night-accent font-serif font-semibold text-sm shrink-0">
          <BookOpen className="w-4 h-4" />
          <span>StoryGit</span>
        </div>
        <span className="text-paper-border dark:text-night-border">/</span>
        <span className="text-sm font-medium truncate max-w-[180px]" title={bookTitle}>
          {bookTitle}
        </span>

        {/* Branch Dropdown */}
        <div className="relative" ref={branchMenuRef}>
          <button
            onClick={() => setBranchMenuOpen((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-paper-sidebar dark:bg-night-bg border border-paper-border dark:border-night-border hover:border-paper-accent/50 dark:hover:border-night-accent/50 transition"
            title="切换主线或平行线（切换前自动无感保存）"
          >
            <GitBranch className="w-3.5 h-3.5 text-paper-accent dark:text-night-accent" />
            <span className="max-w-[150px] truncate">{branchDisplay}</span>
            {gitStatus?.is_dirty && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-500"
                title="工作区有未定稿改动"
              />
            )}
            <ChevronDown className="w-3 h-3 opacity-60" />
          </button>

          {branchMenuOpen && (
            <div className="absolute left-0 mt-1.5 w-72 rounded-lg border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface shadow-lg p-2 z-50">
              <div className="px-2 py-1 text-[11px] font-medium text-paper-muted dark:text-night-muted">
                主线与平行线（切换自动保存当前进度）
              </div>
              <div className="max-h-56 overflow-y-auto space-y-0.5 my-1">
                {branches.map((b) => (
                  <div
                    key={b.name}
                    className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-md hover:bg-paper-sidebar dark:hover:bg-night-bg group"
                  >
                    <button
                      onClick={async () => {
                        setBranchMenuOpen(false);
                        await onSwitchBranch(b.name);
                      }}
                      className="flex items-center gap-2 text-left text-xs flex-1 min-w-0"
                    >
                      <span className="w-3.5 flex justify-center shrink-0">
                        {b.is_current && (
                          <Check className="w-3.5 h-3.5 text-paper-accent dark:text-night-accent" />
                        )}
                      </span>
                      <span className="truncate font-medium">
                        {b.name === 'main' ? '主线 (main)' : b.name}
                      </span>
                    </button>
                    {b.name !== 'main' && (
                      <button
                        onClick={async () => {
                          if (
                            window.confirm(
                              `确认归档分支「${b.name}」？\n（软删除：将重命名为 archive/*，随时可找回）`,
                            )
                          ) {
                            await onArchiveBranch(b.name);
                          }
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-500/10 text-paper-muted hover:text-red-600 transition"
                        title="软删除（归档到 archive/*）"
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleCreate}
                className="mt-2 pt-2 border-t border-paper-border dark:border-night-border flex gap-1.5"
              >
                <input
                  type="text"
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  placeholder="新平行线名，如 暗黑结局"
                  className="flex-1 text-xs px-2 py-1.5 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg focus:outline-none focus:border-paper-accent"
                />
                <button
                  type="submit"
                  disabled={creatingBranch || !newBranchName.trim()}
                  className="px-2.5 py-1.5 rounded text-xs font-medium bg-paper-accent dark:bg-night-accent text-white dark:text-night-bg hover:opacity-90 disabled:opacity-40 flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>开启</span>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Center: Save state & CJK word counts */}
      <div className="hidden md:flex items-center gap-4 text-xs text-paper-muted dark:text-night-muted">
        <span className="flex items-center gap-1.5">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              saveState === 'saving'
                ? 'bg-amber-400 animate-pulse'
                : saveState === 'dirty'
                ? 'bg-amber-500'
                : 'bg-emerald-500'
            }`}
          />
          {saveState === 'saving'
            ? '正在落盘…'
            : saveState === 'dirty'
            ? '编辑中'
            : '已落盘'}
        </span>
        {activeFilePath && (
          <span>
            当前 <strong className="font-medium text-paper-ink dark:text-night-ink">{activeWordCount.toLocaleString()}</strong> 字
          </span>
        )}
        <span>
          全书 <strong className="font-medium text-paper-ink dark:text-night-ink">{totalWordCount.toLocaleString()}</strong> 字
        </span>
        {gitStatus && gitStatus.pending_char_delta > 0 && (
          <span className="text-[11px] opacity-80" title="累计净变动达到阈值或停笔满 3 分钟将写入影子快照">
            快照累计 {gitStatus.pending_char_delta} 字
          </span>
        )}
      </div>

      {/* Right: Restrained action buttons */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={onOpenMilestone}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-paper-accent dark:bg-night-accent text-white dark:text-night-bg hover:opacity-90 transition"
          title="保存手动里程碑节点"
        >
          <Flag className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">里程碑</span>
        </button>

        <button
          onClick={onToggleDiff}
          disabled={!activeFilePath}
          className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs border transition ${
            diffMode
              ? 'border-paper-accent dark:border-night-accent bg-paper-accent/10 text-paper-accent dark:text-night-accent'
              : 'border-paper-border dark:border-night-border hover:bg-paper-sidebar dark:hover:bg-night-bg'
          } disabled:opacity-40`}
          title="中文字符级红绿对比与按段摘取"
        >
          <GitCompare className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">对比</span>
        </button>

        {/* Export Menu */}
        <div className="relative" ref={exportMenuRef}>
          <button
            onClick={() => setExportMenuOpen((v) => !v)}
            className="p-1.5 rounded-md border border-paper-border dark:border-night-border hover:bg-paper-sidebar dark:hover:bg-night-bg transition"
            title="导出手稿"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          {exportMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-48 rounded-lg border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface shadow-lg py-1 text-xs z-50">
              <div className="px-3 py-1 text-[11px] text-paper-muted dark:text-night-muted">
                按 manifest 顺序整书导出
              </div>
              <a
                href={api.getExportUrl({ scope: 'book', format: 'md' })}
                onClick={() => setExportMenuOpen(false)}
                className="block px-3 py-1.5 hover:bg-paper-sidebar dark:hover:bg-night-bg"
              >
                整书导出 (.md)
              </a>
              <a
                href={api.getExportUrl({ scope: 'book', format: 'txt' })}
                onClick={() => setExportMenuOpen(false)}
                className="block px-3 py-1.5 hover:bg-paper-sidebar dark:hover:bg-night-bg"
              >
                整书导出 (.txt)
              </a>
              {activeFilePath && (
                <>
                  <div className="my-1 border-t border-paper-border dark:border-night-border" />
                  <div className="px-3 py-1 text-[11px] text-paper-muted dark:text-night-muted">
                    导出当前文件
                  </div>
                  <a
                    href={api.getExportUrl({
                      scope: 'file',
                      path: activeFilePath,
                      format: 'md',
                    })}
                    onClick={() => setExportMenuOpen(false)}
                    className="block px-3 py-1.5 hover:bg-paper-sidebar dark:hover:bg-night-bg"
                  >
                    当前场次 (.md)
                  </a>
                  <a
                    href={api.getExportUrl({
                      scope: 'file',
                      path: activeFilePath,
                      format: 'txt',
                    })}
                    onClick={() => setExportMenuOpen(false)}
                    className="block px-3 py-1.5 hover:bg-paper-sidebar dark:hover:bg-night-bg"
                  >
                    当前场次 (.txt)
                  </a>
                </>
              )}
            </div>
          )}
        </div>

        <button
          onClick={onOpenSettings}
          className="p-1.5 rounded-md border border-paper-border dark:border-night-border hover:bg-paper-sidebar dark:hover:bg-night-bg transition"
          title="系统与模型设置"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={onToggleDark}
          className="p-1.5 rounded-md border border-paper-border dark:border-night-border hover:bg-paper-sidebar dark:hover:bg-night-bg transition"
          title={darkMode ? '切换浅色纸张模式' : '切换护眼暗色模式'}
        >
          {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>

        <button
          onClick={onToggleFocus}
          className={`p-1.5 rounded-md border transition ${
            focusMode
              ? 'border-paper-accent dark:border-night-accent bg-paper-accent/10 text-paper-accent dark:text-night-accent'
              : 'border-paper-border dark:border-night-border hover:bg-paper-sidebar dark:hover:bg-night-bg'
          }`}
          title={focusMode ? '退出专注模式 (Esc)' : '专注写作模式'}
        >
          {focusMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>
      </div>
    </header>
  );
};
