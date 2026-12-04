"""Background Auto-Checkpoint scheduler driving Shadow Refs (refs/autosave/<branch>)."""

from __future__ import annotations

import asyncio
import logging
import time
from pathlib import Path

from backend.config import load_story_config
from backend.schemas import CheckpointResponse
from backend.services.git_service import GitService

logger = logging.getLogger("storygit.autosave")


class AutosaveManager:
    """Tracks disk edits and fires silent shadow snapshots on idle timeout or char threshold."""

    POLL_INTERVAL_SECONDS = 15

    def __init__(self, repo_path: Path, git_service: GitService) -> None:
        self.repo_path = repo_path
        self.git_service = git_service

        self.last_edit_ts: float | None = None
        self.last_autosave_ts: float | None = None
        self.delta_plus: int = 0
        self.delta_minus: int = 0
        self.pending_char_delta: int = 0
        self.changed_files: list[str] = []

        self._bg_task: asyncio.Task[None] | None = None
        self._trigger_lock = asyncio.Lock()

    def start(self) -> None:
        if self._bg_task is None or self._bg_task.done():
            self._bg_task = asyncio.create_task(self._loop(), name="storygit-autosave-loop")

    async def stop(self) -> None:
        if self._bg_task is not None and not self._bg_task.done():
            self._bg_task.cancel()
            try:
                await self._bg_task
            except asyncio.CancelledError:
                pass
        self._bg_task = None

    def reset_counters(self) -> None:
        self.delta_plus = 0
        self.delta_minus = 0
        self.pending_char_delta = 0
        self.changed_files = []
        self.last_edit_ts = None

    def record_edit(
        self,
        path: str,
        delta_plus: int,
        delta_minus: int,
        edit_magnitude: int,
    ) -> bool:
        """Record a disk save from PUT /api/file and trigger shadow snapshot if threshold met."""
        self.last_edit_ts = time.time()
        self.delta_plus += max(0, delta_plus)
        self.delta_minus += max(0, delta_minus)
        self.pending_char_delta += max(0, edit_magnitude)
        if path not in self.changed_files:
            self.changed_files.append(path)

        cfg = load_story_config(self.repo_path).autosave
        if cfg.enabled and self.pending_char_delta >= cfg.char_threshold:
            asyncio.create_task(self._safe_trigger("threshold"))
            return True
        return False

    async def trigger_now(self) -> CheckpointResponse:
        """Execute a shadow autosave immediately (used by idle timer, beforeunload, pre-AI)."""
        async with self._trigger_lock:
            plus = self.delta_plus
            minus = self.delta_minus
            files = list(self.changed_files)

            result = await self.git_service.create_shadow_autosave(
                delta_plus=plus,
                delta_minus=minus,
                changed_files=files,
            )
            self.reset_counters()
            if not result.skipped:
                self.last_autosave_ts = time.time()
            return result

    async def _safe_trigger(self, reason: str) -> None:
        try:
            res = await self.trigger_now()
            if not res.skipped:
                logger.info("Shadow autosave (%s): %s", reason, res.message)
        except Exception as exc:
            logger.warning("Shadow autosave (%s) failed: %s", reason, exc)

    async def _loop(self) -> None:
        # Prune expired shadow refs once on startup
        try:
            cfg = load_story_config(self.repo_path).autosave
            pruned = await self.git_service.prune_expired_autosaves(cfg.retention_days)
            if pruned:
                logger.info("Pruned %d expired shadow autosave refs", len(pruned))
        except Exception as exc:
            logger.warning("Autosave retention cleanup failed: %s", exc)

        while True:
            await asyncio.sleep(self.POLL_INTERVAL_SECONDS)
            try:
                cfg = load_story_config(self.repo_path).autosave
                if not cfg.enabled:
                    continue
                if self.last_edit_ts is None:
                    continue
                idle_elapsed = time.time() - self.last_edit_ts
                if idle_elapsed >= cfg.idle_seconds and (
                    self.pending_char_delta > 0 or self.changed_files
                ):
                    await self._safe_trigger("idle")
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Autosave ticker error: %s", exc)
