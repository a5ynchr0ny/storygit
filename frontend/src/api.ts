import type {
  AutosaveList,
  CheckpointResponse,
  DiffContent,
  FileData,
  FileWriteResponse,
  GitGraph,
  GitStatus,
  PromptAction,
  SceneNode,
  StashEntry,
  StoryGitConfig,
  WorkspaceTree,
  WorldFileNode,
} from './types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    ...options,
  });
  if (!resp.ok) {
    let detail = `请求失败 (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.detail) detail = String(data.detail);
    } catch {
      // ignore non-json errors
    }
    throw new Error(detail);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  // Workspace & Files
  getWorkspaceTree: () => request<WorkspaceTree>('/api/workspace/tree'),

  readFile: (path: string) =>
    request<FileData>(`/api/file?path=${encodeURIComponent(path)}`),

  writeFile: (payload: {
    path: string;
    raw?: string;
    body?: string;
    frontmatter?: Record<string, unknown>;
  }) =>
    request<FileWriteResponse>('/api/file', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  createScene: (payload: {
    title: string;
    chapter_id?: string;
    volume_id?: string;
    tags?: string[];
  }) =>
    request<SceneNode>('/api/workspace/scenes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createChapter: (payload: { title: string; volume_id?: string }) =>
    request<{ id: string; title: string; scenes: string[] }>('/api/workspace/chapters', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createWorldDoc: (payload: {
    category: 'characters' | 'factions' | 'notes';
    title: string;
  }) =>
    request<WorldFileNode>('/api/workspace/world', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteFile: (path: string) =>
    request<{ deleted: string }>(`/api/file?path=${encodeURIComponent(path)}`, {
      method: 'DELETE',
    }),

  reorderManifest: (payload: { title?: string; volumes: unknown[] }) =>
    request<WorkspaceTree>('/api/manifest/reorder', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getExportUrl: (params: {
    scope: 'book' | 'file';
    path?: string;
    format: 'md' | 'txt';
  }) => {
    const q = new URLSearchParams({
      scope: params.scope,
      format: params.format,
    });
    if (params.path) q.set('path', params.path);
    return `/api/export?${q.toString()}`;
  },

  // Git Control
  getGitStatus: () => request<GitStatus>('/api/git/status'),

  getGitGraph: (limit = 100) =>
    request<GitGraph>(`/api/git/graph?limit=${limit}`),

  branchAction: (payload: {
    action: 'switch' | 'create' | 'archive';
    name: string;
    from_ref?: string;
  }) =>
    request<Record<string, unknown>>('/api/git/branch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  checkpoint: (payload: {
    kind: 'milestone' | 'auto';
    message?: string;
    trigger_summary?: boolean;
  }) =>
    request<CheckpointResponse>('/api/git/checkpoint', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  retroBranch: (payload: { base_commit: string; new_branch: string }) =>
    request<{
      original_branch: string;
      new_branch: string;
      base_commit: string;
      new_head: string;
    }>('/api/git/retro-branch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  squashCommits: (payload: { base_commit: string; message: string }) =>
    request<{ commit_hash: string; message: string }>('/api/git/squash', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAutosaves: (branch?: string, limit = 50) => {
    const q = new URLSearchParams({ limit: String(limit) });
    if (branch) q.set('branch', branch);
    return request<AutosaveList>(`/api/git/autosaves?${q.toString()}`);
  },

  restoreAutosave: (payload: { commit_hash: string; path?: string }) =>
    request<{ restored: string; commit_hash: string }>('/api/git/autosaves/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getStashes: () => request<StashEntry[]>('/api/git/stashes'),

  createStash: (note: string) =>
    request<StashEntry>('/api/git/stashes', {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  restoreStash: (index: number, pop = false) =>
    request<{ status: string; ref: string }>(
      `/api/git/stashes/${index}/restore?pop=${pop}`,
      { method: 'POST' },
    ),

  dropStash: (index: number) =>
    request<{ status: string; ref: string }>(`/api/git/stashes/${index}`, {
      method: 'DELETE',
    }),

  getDiffContent: (refA: string, refB: string, path: string) => {
    const q = new URLSearchParams({ ref_a: refA, ref_b: refB, path });
    return request<DiffContent>(`/api/git/diff-content?${q.toString()}`);
  },

  // LLM & Config
  getConfig: () => request<StoryGitConfig>('/api/config'),

  updateConfig: (config: StoryGitConfig) =>
    request<StoryGitConfig>('/api/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  getPrompts: () => request<PromptAction[]>('/api/llm/prompts'),

  summarizeCommit: (commit: string, wait = true) =>
    request<{ commit: string; status: string; note: string }>(
      `/api/llm/summarize/${encodeURIComponent(commit)}?wait=${wait}`,
      { method: 'POST' },
    ),

  streamLLMAction: async (
    payload: {
      action_id: string;
      path: string;
      selected_text?: string;
      custom_instruction?: string;
      diff_ref_a?: string;
      diff_ref_b?: string;
    },
    callbacks: {
      onMeta?: (meta: {
        action_name: string;
        matched_world: { title: string; path: string; category: string }[];
      }) => void;
      onToken: (token: string) => void;
      onDone?: () => void;
      onError?: (msg: string) => void;
    },
    signal?: AbortSignal,
  ) => {
    const resp = await fetch('/api/llm/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });

    if (!resp.ok || !resp.body) {
      let msg = `AI 请求失败 (${resp.status})`;
      try {
        const err = await resp.json();
        if (err?.detail) msg = String(err.detail);
      } catch {
        // ignore
      }
      callbacks.onError?.(msg);
      return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';
      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;
        try {
          const evt = JSON.parse(jsonStr);
          if (evt.type === 'meta') {
            callbacks.onMeta?.(evt);
          } else if (evt.type === 'token' && typeof evt.text === 'string') {
            callbacks.onToken(evt.text);
          } else if (evt.type === 'done') {
            callbacks.onDone?.();
          } else if (evt.type === 'error') {
            callbacks.onError?.(evt.message || '流式生成发生错误');
          }
        } catch {
          // ignore malformed event chunks
        }
      }
    }
    callbacks.onDone?.();
  },
};
