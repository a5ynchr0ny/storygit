"""Optional LLM extension endpoints: prompt registry, SSE streaming actions, and async commit notes."""

from __future__ import annotations

import asyncio
import json
import logging

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse

from backend.config import load_story_config
from backend.schemas import (
    LLMActionRequest,
    PromptActionDefinition,
    SummarizeResponse,
)
from backend.services.context_builder import build_llm_context
from backend.services.llm_service import (
    LLMError,
    create_llm_provider,
    load_prompt_actions,
    render_prompt_template,
    summarize_commit_to_note,
)

logger = logging.getLogger("storygit.llm_router")
router = APIRouter(prefix="/api/llm", tags=["llm"])


@router.get("/prompts", response_model=list[PromptActionDefinition])
async def list_prompts(request: Request) -> list[PromptActionDefinition]:
    return load_prompt_actions(request.app.state.repo_path)


@router.post("/summarize/{commit}", response_model=SummarizeResponse)
async def summarize_commit(
    request: Request,
    commit: str,
    wait: bool = Query(default=False),
) -> SummarizeResponse:
    cfg = load_story_config(request.app.state.repo_path)
    if not cfg.llm.is_configured:
        raise HTTPException(status_code=400, detail="尚未配置 LLM API Key，无法生成提交摘要")

    git_svc = request.app.state.git
    if wait:
        try:
            note = await summarize_commit_to_note(git_svc, cfg.llm, commit)
            return SummarizeResponse(commit=commit, status="completed", note=note)
        except LLMError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    async def _runner() -> None:
        try:
            await summarize_commit_to_note(git_svc, cfg.llm, commit)
        except Exception as exc:
            logger.warning("Background summarize failed for %s: %s", commit, exc)

    asyncio.create_task(_runner())
    return SummarizeResponse(commit=commit, status="queued", note="")


@router.post("/action")
async def run_llm_action(request: Request, payload: LLMActionRequest) -> StreamingResponse:
    repo_path = request.app.state.repo_path
    cfg = load_story_config(repo_path)

    actions = {a.id: a for a in load_prompt_actions(repo_path)}
    action = actions.get(payload.action_id)
    if not action:
        raise HTTPException(status_code=404, detail=f"未找到动作模板: {payload.action_id}")

    try:
        provider = create_llm_provider(cfg.llm)
    except LLMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # Capture a shadow snapshot before running an AI action so the writer always has a safety net
    try:
        await request.app.state.autosave.trigger_now()
    except Exception:
        pass

    ctx = await build_llm_context(
        repo_path=repo_path,
        git_service=request.app.state.git,
        scene_path=payload.path,
        selected_text=payload.selected_text,
        include_world=action.include_world,
        include_diff=action.include_diff,
        diff_ref_a=payload.diff_ref_a,
        diff_ref_b=payload.diff_ref_b,
    )
    user_prompt = render_prompt_template(
        action.user_prompt,
        ctx=ctx,
        custom_instruction=payload.custom_instruction,
    )

    async def event_stream():
        meta = {
            "type": "meta",
            "action_name": action.name,
            "matched_world": [
                {"title": c.title, "path": c.path, "category": c.category}
                for c in ctx.world_cards
            ],
        }
        yield f"data: {json.dumps(meta, ensure_ascii=False)}\n\n"
        try:
            async for token in provider.stream(action.system_prompt, user_prompt):
                chunk = {"type": "token", "text": token}
                yield f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps({'type': 'done'})}\n\n"
        except Exception as exc:
            err = {"type": "error", "message": str(exc)}
            yield f"data: {json.dumps(err, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
