"""Pydantic request and response models for StoryGit API."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


# --- Frontmatter & File Models ---

class SceneFrontmatter(BaseModel):
    id: str = ""
    title: str = ""
    status: Literal["draft", "revised", "locked"] = "draft"
    tags: list[str] = Field(default_factory=list)
    extra: dict[str, Any] = Field(default_factory=dict)


class FileReadResponse(BaseModel):
    path: str
    raw: str
    body: str
    frontmatter: dict[str, Any] = Field(default_factory=dict)
    has_frontmatter: bool = False
    word_count: int = 0
    mtime: float = 0.0


class FileWriteRequest(BaseModel):
    path: str
    raw: str | None = None
    body: str | None = None
    frontmatter: dict[str, Any] | None = None


class FileWriteResponse(BaseModel):
    path: str
    word_count: int
    char_delta: int
    pending_char_delta: int
    autosave_triggered: bool = False


class CreateSceneRequest(BaseModel):
    title: str
    scene_id: str | None = None
    chapter_id: str | None = None
    volume_id: str | None = None
    tags: list[str] = Field(default_factory=list)
    initial_body: str = ""


class CreateWorldDocRequest(BaseModel):
    category: Literal["characters", "factions", "notes"] = "characters"
    title: str
    slug: str | None = None
    initial_body: str = ""


class CreateChapterRequest(BaseModel):
    title: str
    volume_id: str | None = None


# --- Manifest / Workspace Tree Models ---

class SceneNode(BaseModel):
    id: str
    path: str
    title: str
    status: str = "draft"
    tags: list[str] = Field(default_factory=list)
    word_count: int = 0
    exists: bool = True


class ChapterNode(BaseModel):
    id: str
    title: str
    scenes: list[SceneNode] = Field(default_factory=list)


class VolumeNode(BaseModel):
    id: str
    title: str
    chapters: list[ChapterNode] = Field(default_factory=list)


class WorldFileNode(BaseModel):
    name: str
    title: str
    path: str
    category: str
    word_count: int = 0


class WorkspaceTreeResponse(BaseModel):
    repo_name: str
    repo_path: str
    title: str
    volumes: list[VolumeNode] = Field(default_factory=list)
    orphan_scenes: list[SceneNode] = Field(default_factory=list)
    world: dict[str, list[WorldFileNode]] = Field(default_factory=dict)
    total_word_count: int = 0


class ManifestReorderRequest(BaseModel):
    title: str | None = None
    volumes: list[dict[str, Any]]


# --- Git Models ---

class GitStatusResponse(BaseModel):
    branch: str
    is_dirty: bool
    dirty_files: list[str] = Field(default_factory=list)
    head_hash: str | None = None
    head_is_wip: bool = False
    pending_char_delta: int = 0
    last_autosave_at: float | None = None


class BranchInfo(BaseModel):
    name: str
    is_current: bool = False
    is_archived: bool = False
    commit_hash: str = ""
    last_commit_message: str = ""
    last_commit_time: int = 0


class GraphCommitNode(BaseModel):
    hash: str
    short_hash: str
    parents: list[str] = Field(default_factory=list)
    timestamp: int
    date_iso: str
    message: str
    kind: Literal["milestone", "wip", "auto", "other"] = "other"
    refs: list[str] = Field(default_factory=list)
    note: str = ""


class GitGraphResponse(BaseModel):
    current_branch: str
    head_hash: str | None = None
    branches: list[BranchInfo] = Field(default_factory=list)
    archived_branches: list[BranchInfo] = Field(default_factory=list)
    commits: list[GraphCommitNode] = Field(default_factory=list)


class BranchActionRequest(BaseModel):
    action: Literal["switch", "create", "archive"] = "switch"
    name: str
    from_ref: str | None = None


class CheckpointRequest(BaseModel):
    kind: Literal["milestone", "auto"] = "milestone"
    message: str = ""
    trigger_summary: bool | None = None


class CheckpointResponse(BaseModel):
    kind: str
    commit_hash: str | None = None
    message: str = ""
    skipped: bool = False
    absorbed_wip: bool = False


class RetroBranchRequest(BaseModel):
    base_commit: str
    new_branch: str


class RetroBranchResponse(BaseModel):
    original_branch: str
    new_branch: str
    base_commit: str
    new_head: str


class SquashRequest(BaseModel):
    base_commit: str
    message: str


class SquashResponse(BaseModel):
    commit_hash: str
    message: str


class AutosaveEntry(BaseModel):
    hash: str
    short_hash: str
    timestamp: int
    date_iso: str
    message: str
    files_changed: list[str] = Field(default_factory=list)


class AutosaveListResponse(BaseModel):
    branch: str
    ref_name: str
    entries: list[AutosaveEntry] = Field(default_factory=list)


class AutosaveRestoreRequest(BaseModel):
    commit_hash: str
    path: str | None = None  # None means restore entire workspace snapshot


class StashEntry(BaseModel):
    index: int
    ref: str
    message: str
    timestamp: int = 0


class StashCreateRequest(BaseModel):
    note: str = "临时灵感暂存"


class DiffContentResponse(BaseModel):
    ref_a: str
    ref_b: str
    path: str
    content_a: str
    content_b: str


# --- LLM Models ---

class PromptActionDefinition(BaseModel):
    id: str
    name: str
    description: str = ""
    icon: str = "sparkles"
    include_world: bool = True
    include_diff: bool = False
    system_prompt: str
    user_prompt: str
    builtin: bool = False


class LLMActionRequest(BaseModel):
    action_id: str
    path: str
    selected_text: str = ""
    custom_instruction: str = ""
    diff_ref_a: str | None = None
    diff_ref_b: str | None = None


class SummarizeResponse(BaseModel):
    commit: str
    status: str
    note: str = ""
