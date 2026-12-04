import React, { useEffect, useRef, useState } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { searchKeymap } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { ChevronDown, ChevronUp, Tag, X } from 'lucide-react';

interface MarkdownEditorProps {
  docKey: string;
  body: string;
  frontmatter: Record<string, unknown>;
  hasFrontmatter: boolean;
  darkMode: boolean;
  onBodyChange: (newBody: string) => void;
  onFrontmatterChange: (newFm: Record<string, unknown>) => void;
  onSelectionChange: (selected: string) => void;
  onImmediateSave: () => void;
}

const lightHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.4em', fontWeight: '700', color: '#2A2622' },
  { tag: tags.heading2, fontSize: '1.22em', fontWeight: '600', color: '#2A2622' },
  { tag: tags.heading3, fontSize: '1.1em', fontWeight: '600', color: '#3E3832' },
  { tag: tags.strong, fontWeight: '700', color: '#1F1C18' },
  { tag: tags.emphasis, fontStyle: 'italic', color: '#4A433C' },
  { tag: tags.quote, color: '#6E655B', fontStyle: 'italic' },
  { tag: tags.monospace, fontFamily: 'ui-monospace, monospace', fontSize: '0.9em', color: '#8B5A2B' },
]);

const darkHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.4em', fontWeight: '700', color: '#ECE8DF' },
  { tag: tags.heading2, fontSize: '1.22em', fontWeight: '600', color: '#E5E0D6' },
  { tag: tags.heading3, fontSize: '1.1em', fontWeight: '600', color: '#DDD9D0' },
  { tag: tags.strong, fontWeight: '700', color: '#F3EFE6' },
  { tag: tags.emphasis, fontStyle: 'italic', color: '#C5C0B6' },
  { tag: tags.quote, color: '#9D988E', fontStyle: 'italic' },
  { tag: tags.monospace, fontFamily: 'ui-monospace, monospace', fontSize: '0.9em', color: '#C49A6C' },
]);

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  docKey,
  body,
  frontmatter,
  hasFrontmatter,
  darkMode,
  onBodyChange,
  onFrontmatterChange,
  onSelectionChange,
  onImmediateSave,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latestCallbacks = useRef({
    onBodyChange,
    onSelectionChange,
    onImmediateSave,
  });
  latestCallbacks.current = { onBodyChange, onSelectionChange, onImmediateSave };

  const [metaExpanded, setMetaExpanded] = useState(true);
  const [newTag, setNewTag] = useState('');

  // Mount or recreate CodeMirror instance when docKey or theme changes
  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const saveShortcut = keymap.of([
      {
        key: 'Mod-s',
        preventDefault: true,
        run: () => {
          latestCallbacks.current.onImmediateSave();
          return true;
        },
      },
    ]);

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        latestCallbacks.current.onBodyChange(update.state.doc.toString());
      }
      if (update.selectionSet) {
        const sel = update.state.selection.main;
        if (!sel.empty) {
          latestCallbacks.current.onSelectionChange(
            update.state.sliceDoc(sel.from, sel.to),
          );
        } else {
          latestCallbacks.current.onSelectionChange('');
        }
      }
    });

    const themeSpec = EditorView.theme(
      {
        '&': {
          fontSize: '16.5px',
          color: darkMode ? '#DDD9D0' : '#2A2622',
        },
        '.cm-cursor': {
          borderLeftColor: darkMode ? '#C49A6C' : '#8B5A2B',
          borderLeftWidth: '2px',
        },
        '.cm-activeLine': {
          backgroundColor: 'transparent',
        },
      },
      { dark: darkMode },
    );

    const state = EditorState.create({
      doc: body,
      extensions: [
        history(),
        markdown(),
        EditorView.lineWrapping,
        syntaxHighlighting(darkMode ? darkHighlight : lightHighlight),
        themeSpec,
        cmPlaceholder('在这里落笔…… 支持标准 Markdown，停止输入 1.5 秒自动落盘'),
        saveShortcut,
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        updateListener,
      ],
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Intentionally recreate on docKey or darkMode change only; body sync handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey, darkMode]);

  // Keep external programmatic body replacements (e.g., cherry-pick apply) in sync
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentText = view.state.doc.toString();
    if (currentText !== body) {
      view.dispatch({
        changes: { from: 0, to: currentText.length, insert: body },
      });
    }
  }, [body]);

  const titleVal = String(frontmatter.title || frontmatter.name || '');
  const statusVal = String(frontmatter.status || 'draft');
  const tagsList: string[] = Array.isArray(frontmatter.tags)
    ? frontmatter.tags.map(String)
    : [];

  const updateFmField = (key: string, value: unknown) => {
    onFrontmatterChange({ ...frontmatter, [key]: value });
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full bg-paper-bg dark:bg-night-bg">
      {/* Subtle Frontmatter Header Bar */}
      {hasFrontmatter && (
        <div className="border-b border-paper-border/80 dark:border-night-border/80 bg-paper-surface/50 dark:bg-night-surface/40 px-6 py-2">
          <div className="max-w-[720px] mx-auto">
            <div className="flex items-center justify-between gap-3">
              <input
                type="text"
                value={titleVal}
                onChange={(e) =>
                  updateFmField(
                    'name' in frontmatter && !('title' in frontmatter) ? 'name' : 'title',
                    e.target.value,
                  )
                }
                placeholder="场景标题"
                className="flex-1 bg-transparent font-serif text-lg font-semibold focus:outline-none text-paper-ink dark:text-night-ink"
              />

              <div className="flex items-center gap-2 shrink-0">
                {'status' in frontmatter && (
                  <select
                    value={statusVal}
                    onChange={(e) => updateFmField('status', e.target.value)}
                    className="text-xs px-2 py-1 rounded border border-paper-border dark:border-night-border bg-paper-surface dark:bg-night-bg text-paper-ink dark:text-night-ink focus:outline-none"
                  >
                    <option value="draft">草稿 (draft)</option>
                    <option value="revised">修订中 (revised)</option>
                    <option value="locked">已定稿 (locked)</option>
                  </select>
                )}
                <button
                  onClick={() => setMetaExpanded((v) => !v)}
                  className="p-1 rounded text-paper-muted hover:text-paper-ink dark:hover:text-night-ink"
                  title={metaExpanded ? '收起标签栏' : '展开标签栏'}
                >
                  {metaExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {metaExpanded && 'tags' in frontmatter && (
              <div className="mt-2 flex items-center flex-wrap gap-1.5 text-xs">
                <Tag className="w-3 h-3 text-paper-muted dark:text-night-muted mr-0.5" />
                {tagsList.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-paper-sidebar dark:bg-night-bg border border-paper-border dark:border-night-border text-[11px]"
                  >
                    <span>{tag}</span>
                    <button
                      onClick={() =>
                        updateFmField(
                          'tags',
                          tagsList.filter((t) => t !== tag),
                        )
                      }
                      className="opacity-50 hover:opacity-100"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const t = newTag.trim();
                    if (!t || tagsList.includes(t)) {
                      setNewTag('');
                      return;
                    }
                    updateFmField('tags', [...tagsList, t]);
                    setNewTag('');
                  }}
                  className="inline-flex"
                >
                  <input
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    placeholder="+ 标签回车"
                    className="w-24 bg-transparent text-[11px] px-1.5 py-0.5 border-b border-transparent focus:border-paper-accent focus:outline-none text-paper-muted dark:text-night-muted"
                  />
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CodeMirror 6 Mount Point */}
      <div ref={containerRef} className="flex-1 min-h-0 overflow-hidden" />
    </div>
  );
};
