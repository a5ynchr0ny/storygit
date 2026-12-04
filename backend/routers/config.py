"""Local .storygit/config.json read/update endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Request

from backend.config import StoryGitConfig, load_story_config, save_story_config

router = APIRouter(prefix="/api/config", tags=["config"])


@router.get("")
async def get_config(request: Request) -> dict:
    cfg = load_story_config(request.app.state.repo_path)
    data = cfg.model_dump()
    data["llm"]["is_configured"] = cfg.llm.is_configured
    return data


@router.put("")
async def update_config(request: Request, payload: StoryGitConfig) -> dict:
    saved = save_story_config(request.app.state.repo_path, payload)
    data = saved.model_dump()
    data["llm"]["is_configured"] = saved.llm.is_configured
    return data
