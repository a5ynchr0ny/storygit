"""Workspace, file CRUD, manifest reordering, and manuscript export endpoints."""

from __future__ import annotations

from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

from backend.schemas import (
    CreateChapterRequest,
    CreateSceneRequest,
    CreateWorldDocRequest,
    FileReadResponse,
    FileWriteRequest,
    FileWriteResponse,
    ManifestReorderRequest,
    SceneNode,
    WorkspaceTreeResponse,
    WorldFileNode,
)

router = APIRouter(prefix="/api", tags=["workspace"])


@router.get("/workspace/tree", response_model=WorkspaceTreeResponse)
async def get_workspace_tree(request: Request) -> WorkspaceTreeResponse:
    return request.app.state.workspace.get_workspace_tree()


@router.get("/file", response_model=FileReadResponse)
async def read_file(request: Request, path: str = Query(...)) -> FileReadResponse:
    try:
        return request.app.state.workspace.read_file(path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.put("/file", response_model=FileWriteResponse)
async def write_file(request: Request, payload: FileWriteRequest) -> FileWriteResponse:
    try:
        posix_path, word_count, delta_plus, delta_minus, magnitude = (
            request.app.state.workspace.write_file(payload)
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    autosave_mgr = request.app.state.autosave
    triggered = autosave_mgr.record_edit(
        path=posix_path,
        delta_plus=delta_plus,
        delta_minus=delta_minus,
        edit_magnitude=magnitude,
    )
    return FileWriteResponse(
        path=posix_path,
        word_count=word_count,
        char_delta=delta_plus - delta_minus,
        pending_char_delta=autosave_mgr.pending_char_delta,
        autosave_triggered=triggered,
    )


@router.post("/workspace/scenes", response_model=SceneNode)
async def create_scene(request: Request, payload: CreateSceneRequest) -> SceneNode:
    return request.app.state.workspace.create_scene(payload)


@router.post("/workspace/chapters")
async def create_chapter(request: Request, payload: CreateChapterRequest) -> dict:
    return request.app.state.workspace.create_chapter(payload)


@router.post("/workspace/world", response_model=WorldFileNode)
async def create_world_doc(request: Request, payload: CreateWorldDocRequest) -> WorldFileNode:
    return request.app.state.workspace.create_world_doc(payload)


@router.delete("/file")
async def delete_file(request: Request, path: str = Query(...)) -> dict[str, str]:
    try:
        request.app.state.workspace.delete_file(path)
        return {"deleted": path}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.put("/manifest/reorder", response_model=WorkspaceTreeResponse)
async def reorder_manifest(
    request: Request, payload: ManifestReorderRequest
) -> WorkspaceTreeResponse:
    return request.app.state.workspace.reorder_manifest(payload)


@router.get("/export")
async def export_manuscript(
    request: Request,
    scope: str = Query(default="book"),
    path: str | None = Query(default=None),
    format: str = Query(default="md"),
    strip_frontmatter: bool = Query(default=True),
) -> Response:
    try:
        filename, content = request.app.state.workspace.export_manuscript(
            scope=scope,
            path=path,
            fmt=format,
            strip_frontmatter=strip_frontmatter,
        )
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    media_type = "text/markdown; charset=utf-8" if format == "md" else "text/plain; charset=utf-8"
    encoded_name = quote(filename)
    return Response(
        content=content.encode("utf-8"),
        media_type=media_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_name}",
        },
    )
