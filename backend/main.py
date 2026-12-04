"""StoryGit FastAPI entry point: wires API routers, autosave lifecycle, and static SPA hosting."""

from __future__ import annotations

import logging
import mimetypes
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.config import get_repo_path, load_story_config
from backend.routers import config as config_router
from backend.routers import git as git_router
from backend.routers import llm as llm_router
from backend.routers import workspace as workspace_router
from backend.services.autosave_manager import AutosaveManager
from backend.services.git_service import GitService
from backend.services.workspace_service import WorkspaceService

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("storygit")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

# Windows can map .js/.css to text/plain via the registry, which makes browsers
# refuse to execute module scripts. Register the correct MIME types explicitly.
for _ext, _mime in {
    ".js": "application/javascript",
    ".mjs": "application/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".map": "application/json",
}.items():
    mimetypes.add_type(_mime, _ext)


def create_app(repo_path: Path | None = None) -> FastAPI:
    resolved_repo = (repo_path or get_repo_path()).resolve()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        cfg = load_story_config(resolved_repo)
        git_svc = GitService(resolved_repo)
        ws_svc = WorkspaceService(resolved_repo)
        autosave_mgr = AutosaveManager(resolved_repo, git_svc)

        await git_svc.ensure_repo(
            author_name=cfg.author_name,
            author_email=cfg.author_email,
        )
        seeded = ws_svc.ensure_directory_structure()
        status = await git_svc.get_status()
        if status.head_hash is None and (seeded or status.is_dirty):
            await git_svc.create_milestone("初始化创作仓库")

        app.state.repo_path = resolved_repo
        app.state.git = git_svc
        app.state.workspace = ws_svc
        app.state.autosave = autosave_mgr

        autosave_mgr.start()
        logger.info("StoryGit ready on repo: %s", resolved_repo)
        try:
            yield
        finally:
            await autosave_mgr.stop()

    app = FastAPI(
        title="StoryGit",
        description="Local-First Git writing system for long-form fiction.",
        version="0.1.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            "http://127.0.0.1:8000",
            "http://localhost:8000",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(workspace_router.router)
    app.include_router(git_router.router)
    app.include_router(llm_router.router)
    app.include_router(config_router.router)

    @app.get("/api/health")
    async def health() -> dict[str, str]:
        return {"status": "ok", "repo": str(resolved_repo)}

    # Serve built React SPA when frontend/dist is available
    if FRONTEND_DIST.is_dir():
        assets_dir = FRONTEND_DIST / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def spa_fallback(full_path: str):
            if full_path.startswith("api/") or full_path == "api":
                raise HTTPException(status_code=404, detail="API endpoint not found")
            candidate = (FRONTEND_DIST / full_path).resolve()
            try:
                candidate.relative_to(FRONTEND_DIST.resolve())
                inside_dist = True
            except ValueError:
                inside_dist = False
            if full_path and inside_dist and candidate.is_file():
                return FileResponse(candidate)
            return FileResponse(FRONTEND_DIST / "index.html")

    return app


app = create_app()
