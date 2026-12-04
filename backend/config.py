"""StoryGit application settings and local .storygit/config.json management."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field


class LLMConfig(BaseModel):
    provider: Literal["openai", "gemini"] = "openai"
    api_key: str = ""
    base_url: str = "https://api.openai.com/v1"
    model: str = "gpt-4o-mini"
    proxy: str = ""
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    auto_summarize: bool = False

    @property
    def is_configured(self) -> bool:
        return bool(
            self.api_key.strip()
            or (
                self.provider == "openai"
                and ("localhost" in self.base_url or "127.0.0.1" in self.base_url)
            )
        )


class AutosaveConfig(BaseModel):
    enabled: bool = True
    idle_seconds: int = Field(default=180, ge=15, le=3600)
    char_threshold: int = Field(default=200, ge=20, le=10000)
    retention_days: int = Field(default=14, ge=1, le=365)


class StoryGitConfig(BaseModel):
    llm: LLMConfig = Field(default_factory=LLMConfig)
    autosave: AutosaveConfig = Field(default_factory=AutosaveConfig)
    author_name: str = "StoryGit Writer"
    author_email: str = "writer@storygit.local"


def get_repo_path() -> Path:
    """Resolve the active local story repository directory."""
    env_path = os.environ.get("STORYGIT_REPO", "").strip()
    if env_path:
        return Path(env_path).expanduser().resolve()
    return (Path.cwd() / "my-story-repo").resolve()


def get_config_file(repo_path: Path) -> Path:
    return repo_path / ".storygit" / "config.json"


def load_story_config(repo_path: Path) -> StoryGitConfig:
    config_file = get_config_file(repo_path)
    if not config_file.exists():
        return StoryGitConfig()
    try:
        raw = json.loads(config_file.read_text(encoding="utf-8"))
        return StoryGitConfig.model_validate(raw)
    except Exception:
        return StoryGitConfig()


def save_story_config(repo_path: Path, config: StoryGitConfig) -> StoryGitConfig:
    config_file = get_config_file(repo_path)
    config_file.parent.mkdir(parents=True, exist_ok=True)
    config_file.write_text(
        json.dumps(config.model_dump(), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8", newline="\n",
    )
    return config
