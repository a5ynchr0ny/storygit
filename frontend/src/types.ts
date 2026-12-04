export interface SceneNode {
  id: string;
  path: string;
  title: string;
  status: 'draft' | 'revised' | 'locked' | string;
  tags: string[];
  word_count: number;
  exists: boolean;
}

export interface ChapterNode {
  id: string;
  title: string;
  scenes: SceneNode[];
}

export interface VolumeNode {
  id: string;
  title: string;
  chapters: ChapterNode[];
}

export interface WorldFileNode {
  name: string;
  title: string;
  path: string;
  category: string;
  word_count: number;
}

export interface WorkspaceTree {
  repo_name: string;
  repo_path: string;
  title: string;
  volumes: VolumeNode[];
  orphan_scenes: SceneNode[];
  world: Record<string, WorldFileNode[]>;
  total_word_count: number;
}

export interface FileData {
  path: string;
  raw: string;
  body: string;
  frontmatter: Record<string, unknown>;
  has_frontmatter: boolean;
  word_count: number;
  mtime: number;
}

export interface FileWriteResponse {
  path: string;
  word_count: number;
  char_delta: number;
  pending_char_delta: number;
  autosave_triggered: boolean;
}

export interface GitStatus {
  branch: string;
  is_dirty: boolean;
  dirty_files: string[];
  head_hash: string | null;
  head_is_wip: boolean;
  pending_char_delta: number;
  last_autosave_at: number | null;
}

export interface BranchInfo {
  name: string;
  is_current: boolean;
  is_archived: boolean;
  commit_hash: string;
  last_commit_message: string;
  last_commit_time: number;
}

export interface GraphCommitNode {
  hash: string;
  short_hash: string;
  parents: string[];
  timestamp: number;
  date_iso: string;
  message: string;
  kind: 'milestone' | 'wip' | 'auto' | 'other';
  refs: string[];
  note: string;
}

export interface GitGraph {
  current_branch: string;
  head_hash: string | null;
  branches: BranchInfo[];
  archived_branches: BranchInfo[];
  commits: GraphCommitNode[];
}

export interface CheckpointResponse {
  kind: string;
  commit_hash: string | null;
  message: string;
  skipped: boolean;
  absorbed_wip: boolean;
}

export interface AutosaveEntry {
  hash: string;
  short_hash: string;
  timestamp: number;
  date_iso: string;
  message: string;
  files_changed: string[];
}

export interface AutosaveList {
  branch: string;
  ref_name: string;
  entries: AutosaveEntry[];
}

export interface StashEntry {
  index: number;
  ref: string;
  message: string;
  timestamp: number;
}

export interface DiffContent {
  ref_a: string;
  ref_b: string;
  path: string;
  content_a: string;
  content_b: string;
}

export interface PromptAction {
  id: string;
  name: string;
  description: string;
  icon: string;
  include_world: boolean;
  include_diff: boolean;
  system_prompt: string;
  user_prompt: string;
  builtin: boolean;
}

export interface StoryGitConfig {
  llm: {
    provider: 'openai' | 'gemini';
    api_key: string;
    base_url: string;
    model: string;
    proxy: string;
    temperature: number;
    auto_summarize: boolean;
    is_configured?: boolean;
  };
  autosave: {
    enabled: boolean;
    idle_seconds: number;
    char_threshold: number;
    retention_days: number;
  };
  author_name: string;
  author_email: string;
}

export interface DiffCompareTarget {
  mode: 'git' | 'ai';
  labelA: string;
  labelB: string;
  refA?: string;
  refB?: string;
  path: string;
  contentA: string;
  contentB: string;
  originalSelection?: string;
}
