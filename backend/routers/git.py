"""Git branching, milestones, Shadow Refs autosaves, retroactive branching, squash, stash & diff endpoints."""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException, Query, Request

from backend.config import load_story_config
from backend.schemas import (
    AutosaveListResponse,
    AutosaveRestoreRequest,
    BranchActionRequest,
    CheckpointRequest,
    CheckpointResponse,
    DiffContentResponse,
    GitGraphResponse,
    GitStatusResponse,
    RetroBranchRequest,
    RetroBranchResponse,
    SquashRequest,
    SquashResponse,
    StashCreateRequest,
    StashEntry,
)
from backend.services.git_service import GitServiceError
from backend.services.llm_service import summarize_commit_to_note

logger = logging.getLogger("storygit.git_router")
router = APIRouter(prefix="/api/git", tags=["git"])


@router.get("/status", response_model=GitStatusResponse)
async def git_status(request: Request) -> GitStatusResponse:
    autosave_mgr = request.app.state.autosave
    return await request.app.state.git.get_status(
        pending_char_delta=autosave_mgr.pending_char_delta,
        last_autosave_at=autosave_mgr.last_autosave_ts,
    )


@router.get("/graph", response_model=GitGraphResponse)
async def git_graph(request: Request, limit: int = Query(default=100, ge=1, le=500)) -> GitGraphResponse:
    return await request.app.state.git.get_graph(limit=limit)


@router.post("/branch")
async def branch_action(request: Request, payload: BranchActionRequest) -> dict:
    try:
        result = await request.app.state.git.branch_action(
            action=payload.action,
            name=payload.name,
            from_ref=payload.from_ref,
        )
        request.app.state.autosave.reset_counters()
        return result
    except GitServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/checkpoint", response_model=CheckpointResponse)
async def create_checkpoint(request: Request, payload: CheckpointRequest) -> CheckpointResponse:
    git_svc = request.app.state.git
    autosave_mgr = request.app.state.autosave
    try:
        if payload.kind == "auto":
            return await autosave_mgr.trigger_now()

        res = await git_svc.create_milestone(payload.message)
        autosave_mgr.reset_counters()

        # Optional async commit summarization to git notes (never blocks or changes hash)
        if not res.skipped and res.commit_hash:
            cfg = load_story_config(request.app.state.repo_path)
            should_summarize = (
                payload.trigger_summary
                if payload.trigger_summary is not None
                else cfg.llm.auto_summarize
            )
            if should_summarize and cfg.llm.is_configured:
                async def _bg_summarize(commit_hash: str) -> None:
                    try:
                        await summarize_commit_to_note(git_svc, cfg.llm, commit_hash)
                    except Exception as exc:
                        logger.warning("Async commit summary failed for %s: %s", commit_hash, exc)

                asyncio.create_task(_bg_summarize(res.commit_hash))

        return res
    except GitServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/retro-branch", response_model=RetroBranchResponse)
async def retro_branch(request: Request, payload: RetroBranchRequest) -> RetroBranchResponse:
    try:
        res = await request.app.state.git.retro_branch(
            base_commit=payload.base_commit,
            new_branch=payload.new_branch,
        )
        request.app.state.autosave.reset_counters()
        return res
    except GitServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/squash", response_model=SquashResponse)
async def squash_commits(request: Request, payload: SquashRequest) -> SquashResponse:
    try:
        res = await request.app.state.git.squash_commits(
            base_commit=payload.base_commit,
            message=payload.message,
        )
        request.app.state.autosave.reset_counters()
        return res
    except GitServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/autosaves", response_model=AutosaveListResponse)
async def list_autosaves(
    request: Request,
    branch: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
) -> AutosaveListResponse:
    return await request.app.state.git.list_autosaves(branch=branch, limit=limit)


@router.post("/autosaves/restore")
async def restore_autosave(request: Request, payload: AutosaveRestoreRequest) -> dict[str, str]:
    try:
        return await request.app.state.git.restore_autosave(
            commit_hash=payload.commit_hash,
            path=payload.path,
        )
    except GitServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/stashes", response_model=list[StashEntry])
async def list_stashes(request: Request) -> list[StashEntry]:
    return await request.app.state.git.list_stashes()


@router.post("/stashes", response_model=StashEntry)
async def create_stash(request: Request, payload: StashCreateRequest) -> StashEntry:
    try:
        entry = await request.app.state.git.create_stash(payload.note)
        request.app.state.autosave.reset_counters()
        return entry
    except GitServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/stashes/{index}/restore")
async def restore_stash(
    request: Request,
    index: int,
    pop: bool = Query(default=False),
) -> dict[str, str]:
    try:
        return await request.app.state.git.restore_stash(index=index, pop=pop)
    except GitServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/stashes/{index}")
async def drop_stash(request: Request, index: int) -> dict[str, str]:
    try:
        return await request.app.state.git.drop_stash(index=index)
    except GitServiceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/diff-content", response_model=DiffContentResponse)
async def diff_content(
    request: Request,
    ref_a: str = Query(...),
    ref_b: str = Query(default="WORKTREE"),
    path: str = Query(...),
) -> DiffContentResponse:
    return await request.app.state.git.get_diff_content(ref_a=ref_a, ref_b=ref_b, path=path)
