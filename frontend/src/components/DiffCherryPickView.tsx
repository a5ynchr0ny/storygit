import React, { useEffect, useMemo, useState } from 'react';
import { Check, CheckSquare, Columns, FileDiff, Square, X } from 'lucide-react';
import type { BranchInfo, DiffCompareTarget } from '../types';
import {
  buildParagraphDiffBlocks,
  computeCharDiff,
  DIFF_DELETE,
  DIFF_INSERT,
  stripFrontmatter,
} from '../utils/diff';

interface DiffCherryPickViewProps {
  target: DiffCompareTarget;
  branches: BranchInfo[];
  onChangeGitRefs: (refA: string, refB: string) => Promise<void>;
  onApplyCherryPick: (mergedBody: string) => void;
  onClose: () => void;
}

export const DiffCherryPickView: React.FC<DiffCherryPickViewProps> = ({
  target,
  branches,
  onChangeGitRefs,
  onApplyCherryPick,
  onClose,
}) => {
  const [viewStyle, setViewStyle] = useState<'cherrypick' | 'unified'>('cherrypick');
  const [stripFm, setStripFm] = useState(true);

  const cleanA = useMemo(
    () => (stripFm ? stripFrontmatter(target.contentA) : target.contentA),
    [target.contentA, stripFm],
  );
  const cleanB = useMemo(
    () => (stripFm ? stripFrontmatter(target.contentB) : target.contentB),
    [target.contentB, stripFm],
  );

  const blocks = useMemo(() => buildParagraphDiffBlocks(cleanA, cleanB), [cleanA, cleanB]);
  const unifiedDiffs = useMemo(() => computeCharDiff(cleanA, cleanB), [cleanA, cleanB]);

  // Default: keep B for Git comparisons; unchecked for AI so writer intentionally adopts paragraphs
  const [adoptBMap, setAdoptBMap] = useState<Record<number, boolean>>({});

  useEffect(() => {
    const next: Record<number, boolean> = {};
    blocks.forEach((b) => {
      next[b.index] = target.mode === 'git';
    });
    setAdoptBMap(next);
  }, [blocks, target.mode]);

  const toggleBlock = (idx: number) => {
    setAdoptBMap((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const setAll = (adoptB: boolean) => {
    const next: Record<number, boolean> = {};
    blocks.forEach((b) => {
      next[b.index] = adoptB;
    });
    setAdoptBMap(next);
  };

  const handleApply = () => {
    const merged = blocks
      .map((b) => {
        if (!b.hasChanges) return b.textA;
        return adoptBMap[b.index] ? b.textB : b.textA;
      })
      .filter((p) => p.trim().length > 0)
      .join('\n\n');
    onApplyCherryPick(merged);
  };

  const refOptions = [
    { value: 'WORKTREE', label: '当前工作区（编辑器最新）' },
    { value: 'HEAD', label: '当前分支最新里程碑 (HEAD)' },
    ...branches.map((b) => ({
      value: b.name,
      label: b.name === 'main' ? '主线 (main)' : `分支 ${b.name}`,
    })),
  ];

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full bg-paper-bg dark:bg-night-bg">
      {/* Diff Header */}
      <div className="px-5 py-2.5 border-b border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs">
          <FileDiff className="w-4 h-4 text-paper-accent dark:text-night-accent" />
          <span className="font-semibold">
            {target.mode === 'ai' ? 'AI 修订对比与按段采纳' : '中文字符级修订对比'}
          </span>
          <span className="text-paper-muted dark:text-night-muted font-mono text-[11px]">
            {target.path}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {target.mode === 'git' && target.refA && target.refB && (
            <div className="flex items-center gap-1.5 text-xs">
              <select
                value={target.refA}
                onChange={(e) => onChangeGitRefs(e.target.value, target.refB!)}
                className="px-2 py-1 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg max-w-[160px]"
              >
                {!refOptions.some((o) => o.value === target.refA) && (
                  <option value={target.refA}>{target.labelA}</option>
                )}
                {refOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    旧/左：{o.label}
                  </option>
                ))}
              </select>
              <span className="text-paper-muted">→</span>
              <select
                value={target.refB}
                onChange={(e) => onChangeGitRefs(target.refA!, e.target.value)}
                className="px-2 py-1 rounded border border-paper-border dark:border-night-border bg-paper-bg dark:bg-night-bg max-w-[160px]"
              >
                {!refOptions.some((o) => o.value === target.refB) && (
                  <option value={target.refB}>{target.labelB}</option>
                )}
                {refOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    新/右：{o.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="inline-flex rounded-md border border-paper-border dark:border-night-border overflow-hidden text-xs">
            <button
              onClick={() => setViewStyle('cherrypick')}
              className={`px-2.5 py-1 flex items-center gap-1 ${
                viewStyle === 'cherrypick'
                  ? 'bg-paper-accent/15 text-paper-accent dark:text-night-accent font-medium'
                  : 'hover:bg-paper-sidebar dark:hover:bg-night-bg'
              }`}
            >
              <Columns className="w-3 h-3" />
              <span>按段摘取</span>
            </button>
            <button
              onClick={() => setViewStyle('unified')}
              className={`px-2.5 py-1 ${
                viewStyle === 'unified'
                  ? 'bg-paper-accent/15 text-paper-accent dark:text-night-accent font-medium'
                  : 'hover:bg-paper-sidebar dark:hover:bg-night-bg'
              }`}
            >
              全文划痕
            </button>
          </div>

          <label className="flex items-center gap-1 text-xs text-paper-muted cursor-pointer">
            <input
              type="checkbox"
              checked={stripFm}
              onChange={(e) => setStripFm(e.target.checked)}
              className="rounded"
            />
            <span>仅对比正文</span>
          </label>

          <button
            onClick={onClose}
            className="p-1.5 rounded hover:bg-paper-sidebar dark:hover:bg-night-bg text-paper-muted"
            title="返回编辑器"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Sub-bar legend & Cherry-pick controls */}
      <div className="px-5 py-2 border-b border-paper-border/60 dark:border-night-border/60 bg-paper-sidebar/50 dark:bg-night-sidebar/50 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 text-paper-muted dark:text-night-muted">
          <span>
            <span className="inline-block px-1 rounded bg-red-500/15 text-red-700 dark:text-red-300 line-through mr-1">
              删去
            </span>
            {target.labelA}
          </span>
          <span>
            <span className="inline-block px-1 rounded bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 underline decoration-emerald-500/70 mr-1">
              新增
            </span>
            {target.labelB}
          </span>
        </div>

        {viewStyle === 'cherrypick' && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setAll(false)}
              className="px-2 py-1 rounded border border-paper-border dark:border-night-border hover:bg-paper-surface dark:hover:bg-night-surface"
            >
              全选左侧
            </button>
            <button
              onClick={() => setAll(true)}
              className="px-2 py-1 rounded border border-paper-border dark:border-night-border hover:bg-paper-surface dark:hover:bg-night-surface"
            >
              全选右侧
            </button>
            <button
              onClick={handleApply}
              className="flex items-center gap-1 px-3 py-1 rounded bg-paper-accent dark:bg-night-accent text-white dark:text-night-bg font-medium hover:opacity-90"
            >
              <Check className="w-3.5 h-3.5" />
              <span>采纳所选段落到编辑器</span>
            </button>
          </div>
        )}
      </div>

      {/* Diff Body */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-[780px] mx-auto font-serif text-[16px] leading-[1.95]">
          {viewStyle === 'unified' ? (
            <div className="whitespace-pre-wrap break-words bg-paper-surface dark:bg-night-surface p-6 rounded-lg border border-paper-border dark:border-night-border">
              {unifiedDiffs.map(([op, text], i) => {
                if (op === DIFF_DELETE) {
                  return (
                    <del
                      key={i}
                      className="bg-red-500/15 text-red-700 dark:text-red-300 line-through decoration-red-500/70 px-0.5 rounded-sm"
                    >
                      {text}
                    </del>
                  );
                }
                if (op === DIFF_INSERT) {
                  return (
                    <ins
                      key={i}
                      className="bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 no-underline border-b border-emerald-500/70 px-0.5 rounded-sm"
                    >
                      {text}
                    </ins>
                  );
                }
                return <span key={i}>{text}</span>;
              })}
            </div>
          ) : (
            <div className="space-y-3">
              {blocks.length === 0 && (
                <div className="text-center text-sm font-sans text-paper-muted py-12">
                  两个版本均为空内容
                </div>
              )}
              {blocks.map((block) => {
                const useB = !!adoptBMap[block.index];
                return (
                  <div
                    key={block.index}
                    className={`rounded-lg border p-4 transition ${
                      block.hasChanges
                        ? 'border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-surface'
                        : 'border-transparent bg-transparent opacity-80'
                    }`}
                  >
                    {block.hasChanges && (
                      <div className="flex items-center justify-between mb-2 pb-2 border-b border-paper-border/60 dark:border-night-border/60 font-sans text-xs">
                        <span className="text-paper-muted dark:text-night-muted">
                          第 {block.index + 1} 段 · 有修订
                        </span>
                        <button
                          onClick={() => toggleBlock(block.index)}
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border transition ${
                            useB
                              ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-paper-border dark:border-night-border text-paper-muted hover:text-paper-ink dark:hover:text-night-ink'
                          }`}
                        >
                          {useB ? (
                            <CheckSquare className="w-3.5 h-3.5" />
                          ) : (
                            <Square className="w-3.5 h-3.5" />
                          )}
                          <span>{useB ? `采纳：${target.labelB}` : `保留：${target.labelA}`}</span>
                        </button>
                      </div>
                    )}

                    <div className="whitespace-pre-wrap break-words">
                      {block.diffs.map(([op, text], j) => {
                        if (op === DIFF_DELETE) {
                          return (
                            <del
                              key={j}
                              className="bg-red-500/15 text-red-700 dark:text-red-300 line-through decoration-red-500/70 px-0.5 rounded-sm"
                            >
                              {text}
                            </del>
                          );
                        }
                        if (op === DIFF_INSERT) {
                          return (
                            <ins
                              key={j}
                              className="bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 no-underline border-b border-emerald-500/70 px-0.5 rounded-sm"
                            >
                              {text}
                            </ins>
                          );
                        }
                        return <span key={j}>{text}</span>;
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
