"""Async Git CLI wrapper with repo-level locking and Shadow Refs autosave support.

All Git interactions are isolated in this module. Uses native `git` via
`asyncio.create_subprocess_exec` for zero-compilation cross-platform portability.
"""

from __future__ import annotations

import asyncio
import os
import re
import tempfile
import time
from datetime import datetime
from pathlib import Path
from typing import Literal

from backend.schemas import (
    AutosaveEntry,
    AutosaveListResponse,
    BranchInfo,
    CheckpointResponse,
    DiffContentResponse,
    GitGraphResponse,
    GitStatusResponse,
    GraphCommitNode,
    RetroBranchResponse,
    SquashResponse,
    StashEntry,
)


class GitServiceError(RuntimeError):
    """Raised when a Git command or repository constraint fails."""


def _classify_commit(message: str) -> Literal["milestone", "wip", "auto", "other"]:
    stripped = message.strip()
    if stripped.startswith("[milestone]"):
        return "milestone"
    if stripped.startswith("[wip]"):
        return "wip"
    if stripped.startswith("[auto]"):
        return "auto"
    return "other"


def _to_posix_relpath(path: str) -> str:
    return path.replace("\\", "/").lstrip("/")


class GitService:
    """Thread/coroutine-safe Git repository engine for a single local story repo."""

    SHADOW_PREFIX = "refs/autosave/"
    ARCHIVE_PREFIX = "archive/"

    def __init__(self, repo_path: Path) -> None:
        self.repo_path = repo_path.resolve()
        self._lock = asyncio.Lock()

    async def _run_git(
        self,
        *args: str,
        env_override: dict[str, str] | None = None,
        check: bool = True,
        stdin_data: bytes | None = None,
    ) -> tuple[int, str, str]:
        """Execute git with UTF-8/LF safety flags and no shell interpolation."""
        cmd = [
            "git",
            "-c",
            "core.quotepath=false",
            "-c",
            "i18n.commitencoding=utf-8",
            "-c",
            "i18n.logoutputencoding=utf-8",
            *args,
        ]
        env = os.environ.copy()
        env.setdefault("GIT_TERMINAL_PROMPT", "0")
        if env_override:
            env.update(env_override)

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            cwd=str(self.repo_path),
            stdin=asyncio.subprocess.PIPE if stdin_data is not None else asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
        )
        stdout_b, stderr_b = await proc.communicate(stdin_data)
        stdout = stdout_b.decode("utf-8", errors="replace")
        stderr = stderr_b.decode("utf-8", errors="replace")
        rc = proc.returncode if proc.returncode is not None else 1

        if check and rc != 0:
            raise GitServiceError(
                f"Git command failed ({' '.join(args)}): {stderr.strip() or stdout.strip()}"
            )
        return rc, stdout, stderr

    async def ensure_repo(
        self,
        author_name: str = "StoryGit Writer",
        author_email: str = "writer@storygit.local",
    ) -> None:
        """Initialize repo if needed and enforce Windows/Chinese-safe Git settings."""
        async with self._lock:
            self.repo_path.mkdir(parents=True, exist_ok=True)
            git_dir = self.repo_path / ".git"
            if not git_dir.exists():
                rc, _, _ = await self._run_git("init", "-b", "main", check=False)
                if rc != 0:
                    await self._run_git("init")
                    await self._run_git("symbolic-ref", "HEAD", "refs/heads/main", check=False)

            # Enforce cross-platform Chinese filename & LF newline protections
            await self._run_git("config", "--local", "core.quotepath", "false")
            await self._run_git("config", "--local", "i18n.commitencoding", "utf-8")
            await self._run_git("config", "--local", "i18n.logoutputencoding", "utf-8")
            await self._run_git("config", "--local", "core.autocrlf", "false")

            # Ensure commit identity exists locally so commits never fail on fresh setups
            rc_name, out_name, _ = await self._run_git("config", "user.name", check=False)
            if rc_name != 0 or not out_name.strip():
                await self._run_git("config", "--local", "user.name", author_name)
            rc_email, out_email, _ = await self._run_git("config", "user.email", check=False)
            if rc_email != 0 or not out_email.strip():
                await self._run_git("config", "--local", "user.email", author_email)

            # Ensure .storygit/ is ignored
            gitignore = self.repo_path / ".gitignore"
            existing = gitignore.read_text(encoding="utf-8") if gitignore.exists() else ""
            lines = [line.strip() for line in existing.splitlines()]
            if ".storygit/" not in lines and ".storygit" not in lines:
                prefix = existing.rstrip("\n") + "\n" if existing.strip() else ""
                gitignore.write_text(prefix + ".storygit/\n", encoding="utf-8", newline="\n")

    # ------------------------------------------------------------------
    # Internal unlocked helpers (callers must hold self._lock)
    # ------------------------------------------------------------------

    async def _current_branch_unlocked(self) -> str:
        rc, out, _ = await self._run_git("symbolic-ref", "--short", "HEAD", check=False)
        if rc == 0 and out.strip():
            return out.strip()
        # Fallback for detached HEAD
        rc2, out2, _ = await self._run_git("rev-parse", "--short", "HEAD", check=False)
        if rc2 == 0 and out2.strip():
            return f"detached@{out2.strip()}"
        return "main"

    async def _head_hash_unlocked(self) -> str | None:
        rc, out, _ = await self._run_git("rev-parse", "--verify", "HEAD", check=False)
        return out.strip() if rc == 0 and out.strip() else None

    async def _head_subject_unlocked(self) -> str:
        rc, out, _ = await self._run_git("log", "-1", "--format=%s", "HEAD", check=False)
        return out.strip() if rc == 0 else ""

    async def _dirty_files_unlocked(self) -> list[str]:
        """Parse `git status --porcelain=v1 -uall -z` for exact UTF-8 paths."""
        _, out, _ = await self._run_git("status", "--porcelain=v1", "-uall", "-z")
        if not out:
            return []
        entries = out.split("\0")
        files: list[str] = []
        idx = 0
        while idx < len(entries):
            entry = entries[idx]
            if not entry:
                idx += 1
                continue
            status_code = entry[:2]
            filepath = entry[3:]
            if filepath:
                files.append(filepath)
            # Renamed or copied entries emit an extra NUL-terminated original path
            if "R" in status_code or "C" in status_code:
                idx += 2
            else:
                idx += 1
        return files

    async def _ref_exists_unlocked(self, ref: str) -> bool:
        rc, _, _ = await self._run_git("rev-parse", "--verify", "--quiet", ref, check=False)
        return rc == 0

    async def _is_ancestor_unlocked(self, ancestor: str, descendant: str = "HEAD") -> bool:
        rc, _, _ = await self._run_git(
            "merge-base", "--is-ancestor", ancestor, descendant, check=False
        )
        return rc == 0

    async def _commit_wip_if_dirty_unlocked(self, reason: str = "切离前暂存") -> str | None:
        """Create or update a single [wip] commit on current branch if dirty."""
        dirty = await self._dirty_files_unlocked()
        if not dirty:
            return None

        now_str = datetime.now().strftime("%H:%M")
        wip_msg = f"[wip] {reason} ({now_str})"
        head_subject = await self._head_subject_unlocked()
        head_is_wip = head_subject.startswith("[wip]")

        await self._run_git("add", "-A")
        if head_is_wip:
            has_parent = await self._ref_exists_unlocked("HEAD~1")
            if has_parent:
                await self._run_git("reset", "--soft", "HEAD~1")
                await self._run_git("add", "-A")
                # Check if changes actually differ from HEAD~1
                rc_diff, _, _ = await self._run_git("diff", "--cached", "--quiet", check=False)
                if rc_diff == 0:
                    return await self._head_hash_unlocked()
                await self._run_git("commit", "-m", wip_msg)
            else:
                await self._run_git("commit", "--amend", "-m", wip_msg)
        else:
            await self._run_git("commit", "-m", wip_msg)

        return await self._head_hash_unlocked()

    # ------------------------------------------------------------------
    # Public Status & Graph Queries
    # ------------------------------------------------------------------

    async def get_status(
        self,
        pending_char_delta: int = 0,
        last_autosave_at: float | None = None,
    ) -> GitStatusResponse:
        async with self._lock:
            branch = await self._current_branch_unlocked()
            dirty_files = await self._dirty_files_unlocked()
            head_hash = await self._head_hash_unlocked()
            head_subject = await self._head_subject_unlocked() if head_hash else ""
            return GitStatusResponse(
                branch=branch,
                is_dirty=len(dirty_files) > 0,
                dirty_files=dirty_files,
                head_hash=head_hash,
                head_is_wip=head_subject.startswith("[wip]"),
                pending_char_delta=pending_char_delta,
                last_autosave_at=last_autosave_at,
            )

    async def get_graph(self, limit: int = 100) -> GitGraphResponse:
        async with self._lock:
            current_branch = await self._current_branch_unlocked()
            head_hash = await self._head_hash_unlocked()

            # List all local branches under refs/heads/
            _, ref_out, _ = await self._run_git(
                "for-each-ref",
                "--sort=-committerdate",
                "--format=%(refname:short)%1f%(HEAD)%1f%(objectname)%1f%(committerdate:unix)%1f%(subject)",
                "refs/heads/",
                check=False,
            )
            branches: list[BranchInfo] = []
            archived: list[BranchInfo] = []
            for line in ref_out.splitlines():
                if not line.strip():
                    continue
                parts = line.split("\x1f")
                if len(parts) < 5:
                    continue
                name, head_marker, obj_hash, ts_str, subj = parts[:5]
                is_arch = name.startswith(self.ARCHIVE_PREFIX)
                info = BranchInfo(
                    name=name,
                    is_current=(head_marker.strip() == "*"),
                    is_archived=is_arch,
                    commit_hash=obj_hash.strip(),
                    last_commit_message=subj.strip(),
                    last_commit_time=int(ts_str) if ts_str.isdigit() else 0,
                )
                if is_arch:
                    archived.append(info)
                else:
                    branches.append(info)

            commits: list[GraphCommitNode] = []
            if head_hash is not None:
                rc, log_out, _ = await self._run_git(
                    "log",
                    f"--exclude={self.SHADOW_PREFIX}*",
                    "--exclude=refs/stash",
                    "--exclude=refs/notes/*",
                    "--all",
                    f"-n{max(1, min(limit, 500))}",
                    "--topo-order",
                    "--format=%x1e%H%x1f%h%x1f%P%x1f%ct%x1f%cI%x1f%D%x1f%s%x1f%N",
                    check=False,
                )
                if rc == 0 and log_out:
                    for record in log_out.split("\x1e"):
                        if not record.strip():
                            continue
                        fields = record.split("\x1f")
                        if len(fields) < 8:
                            continue
                        full_h, short_h, parents_s, ts_s, iso_s, refs_s, subject, note = (
                            fields[0].strip(),
                            fields[1].strip(),
                            fields[2].strip(),
                            fields[3].strip(),
                            fields[4].strip(),
                            fields[5].strip(),
                            fields[6].strip(),
                            fields[7].strip(),
                        )
                        refs = [r.strip() for r in refs_s.split(",") if r.strip()]
                        commits.append(
                            GraphCommitNode(
                                hash=full_h,
                                short_hash=short_h,
                                parents=parents_s.split() if parents_s else [],
                                timestamp=int(ts_s) if ts_s.isdigit() else 0,
                                date_iso=iso_s,
                                message=subject,
                                kind=_classify_commit(subject),
                                refs=refs,
                                note=note,
                            )
                        )

            return GitGraphResponse(
                current_branch=current_branch,
                head_hash=head_hash,
                branches=branches,
                archived_branches=archived,
                commits=commits,
            )

    # ------------------------------------------------------------------
    # Branching, Soft-Archive, Milestones & Squash
    # ------------------------------------------------------------------

    async def branch_action(
        self,
        action: Literal["switch", "create", "archive"],
        name: str,
        from_ref: str | None = None,
    ) -> dict[str, str | bool]:
        """Switch, create, or soft-archive a branch without ever failing on dirty trees."""
        clean_name = name.strip()
        if not clean_name:
            raise GitServiceError("分支名称不能为空")

        async with self._lock:
            current_branch = await self._current_branch_unlocked()

            if action == "archive":
                if clean_name == "main":
                    raise GitServiceError("主线 main 不允许归档删除")
                if not await self._ref_exists_unlocked(f"refs/heads/{clean_name}"):
                    raise GitServiceError(f"分支 {clean_name} 不存在")
                if clean_name == current_branch:
                    if not await self._ref_exists_unlocked("refs/heads/main"):
                        raise GitServiceError("请先切换到其他分支后再归档当前分支")
                    await self._commit_wip_if_dirty_unlocked(reason="归档前暂存")
                    await self._run_git("checkout", "main")

                ts = datetime.now().strftime("%Y%m%d-%H%M%S")
                archived_name = f"{self.ARCHIVE_PREFIX}{clean_name}-{ts}"
                await self._run_git("branch", "-m", clean_name, archived_name)

                # Migrate shadow autosave ref along with the archived branch
                old_shadow = f"{self.SHADOW_PREFIX}{clean_name}"
                if await self._ref_exists_unlocked(old_shadow):
                    _, shadow_hash, _ = await self._run_git("rev-parse", old_shadow)
                    await self._run_git(
                        "update-ref",
                        f"{self.SHADOW_PREFIX}{archived_name}",
                        shadow_hash.strip(),
                    )
                    await self._run_git("update-ref", "-d", old_shadow)

                return {
                    "action": "archive",
                    "original": clean_name,
                    "archived_name": archived_name,
                    "current_branch": await self._current_branch_unlocked(),
                }

            # Validate branch name format for create/switch
            rc_fmt, _, _ = await self._run_git("check-ref-format", "--branch", clean_name, check=False)
            if rc_fmt != 0:
                raise GitServiceError(f"非法分支名称: {clean_name}")

            if action == "switch":
                if clean_name == current_branch:
                    return {
                        "action": "switch",
                        "branch": current_branch,
                        "wip_created": False,
                    }
                if not await self._ref_exists_unlocked(f"refs/heads/{clean_name}"):
                    raise GitServiceError(f"目标分支 {clean_name} 不存在")
                wip = await self._commit_wip_if_dirty_unlocked(reason="切换分支前暂存")
                await self._run_git("checkout", clean_name)
                return {
                    "action": "switch",
                    "branch": clean_name,
                    "wip_created": wip is not None,
                }

            # action == "create"
            if await self._ref_exists_unlocked(f"refs/heads/{clean_name}"):
                raise GitServiceError(f"分支 {clean_name} 已存在")

            head_hash = await self._head_hash_unlocked()
            if head_hash is None:
                raise GitServiceError("仓库尚无任何初始提交，请先保存一次里程碑后再创建平行线")

            wip = await self._commit_wip_if_dirty_unlocked(reason="开启平行线前暂存")
            if from_ref:
                await self._run_git("checkout", "-b", clean_name, from_ref)
            else:
                await self._run_git("checkout", "-b", clean_name)
            return {
                "action": "create",
                "branch": clean_name,
                "wip_created": wip is not None,
            }

    async def create_milestone(self, title: str) -> CheckpointResponse:
        """Create a clean [milestone] commit, absorbing any tip [wip] commit automatically."""
        clean_title = title.strip() or f"手动节点 {datetime.now().strftime('%m-%d %H:%M')}"
        if not clean_title.startswith("[milestone]"):
            commit_msg = f"[milestone] {clean_title}"
        else:
            commit_msg = clean_title

        async with self._lock:
            dirty = await self._dirty_files_unlocked()
            head_hash = await self._head_hash_unlocked()
            head_subject = await self._head_subject_unlocked() if head_hash else ""
            head_is_wip = head_subject.startswith("[wip]")

            if not dirty and not head_is_wip:
                return CheckpointResponse(
                    kind="milestone",
                    commit_hash=head_hash,
                    message="工作区没有新改动",
                    skipped=True,
                    absorbed_wip=False,
                )

            absorbed_wip = False
            if head_is_wip:
                has_parent = await self._ref_exists_unlocked("HEAD~1")
                if has_parent:
                    await self._run_git("reset", "--soft", "HEAD~1")
                    absorbed_wip = True
                    await self._run_git("add", "-A")
                    rc_diff, _, _ = await self._run_git("diff", "--cached", "--quiet", check=False)
                    if rc_diff == 0:
                        # Working tree matches parent after absorbing wip
                        return CheckpointResponse(
                            kind="milestone",
                            commit_hash=await self._head_hash_unlocked(),
                            message="已吸收暂存节点（内容与上一里程碑一致）",
                            skipped=True,
                            absorbed_wip=True,
                        )
                    await self._run_git("commit", "-m", commit_msg)
                else:
                    await self._run_git("add", "-A")
                    await self._run_git("commit", "--amend", "-m", commit_msg)
                    absorbed_wip = True
            else:
                await self._run_git("add", "-A")
                await self._run_git("commit", "-m", commit_msg)

            new_hash = await self._head_hash_unlocked()
            return CheckpointResponse(
                kind="milestone",
                commit_hash=new_hash,
                message=commit_msg,
                skipped=False,
                absorbed_wip=absorbed_wip,
            )

    async def retro_branch(self, base_commit: str, new_branch: str) -> RetroBranchResponse:
        """Peel commits after `base_commit` onto a new parallel branch and roll back current branch.

        Steps:
        1. If working tree is dirty, commit a [wip] node so nothing is lost.
        2. Create `<new_branch>` pointing at current HEAD.
        3. Reset original branch hard to `base_commit`.
        4. Checkout `<new_branch>`.
        """
        raw_name = new_branch.strip()
        if not raw_name:
            raise GitServiceError("新平行线名称不能为空")
        target_branch = raw_name if "/" in raw_name else f"if/{raw_name}"

        async with self._lock:
            rc_fmt, _, _ = await self._run_git("check-ref-format", "--branch", target_branch, check=False)
            if rc_fmt != 0:
                raise GitServiceError(f"非法分支名称: {target_branch}")

            original_branch = await self._current_branch_unlocked()
            if original_branch.startswith("detached@"):
                raise GitServiceError("当前处于游离状态，无法执行事后开分支")

            if await self._ref_exists_unlocked(f"refs/heads/{target_branch}"):
                raise GitServiceError(f"平行线 {target_branch} 已存在")

            if not await self._ref_exists_unlocked(base_commit):
                raise GitServiceError(f"历史节点 {base_commit} 不存在")

            if not await self._is_ancestor_unlocked(base_commit, "HEAD"):
                raise GitServiceError("所选节点不是当前分支的祖先节点，无法剥离")

            # Preserve any uncommitted changes before branching off
            await self._commit_wip_if_dirty_unlocked(reason="事后分叉前自动保存")

            _, base_hash_out, _ = await self._run_git("rev-parse", base_commit)
            base_hash = base_hash_out.strip()
            head_hash = await self._head_hash_unlocked()
            if not head_hash or head_hash == base_hash:
                raise GitServiceError("该节点之后没有新的改动可供剥离")

            await self._run_git("branch", target_branch, head_hash)
            await self._run_git("reset", "--hard", base_hash)
            await self._run_git("checkout", target_branch)

            return RetroBranchResponse(
                original_branch=original_branch,
                new_branch=target_branch,
                base_commit=base_hash,
                new_head=head_hash,
            )

    async def squash_commits(self, base_commit: str, message: str) -> SquashResponse:
        """Squash commits after `base_commit` up to HEAD into a single [milestone] commit."""
        clean_msg = message.strip()
        if not clean_msg:
            raise GitServiceError("合并后的里程碑标题不能为空")
        commit_msg = clean_msg if clean_msg.startswith("[milestone]") else f"[milestone] {clean_msg}"

        async with self._lock:
            if not await self._ref_exists_unlocked(base_commit):
                raise GitServiceError(f"基准节点 {base_commit} 不存在")
            if not await self._is_ancestor_unlocked(base_commit, "HEAD"):
                raise GitServiceError("基准节点不是当前分支的祖先")

            _, base_hash_out, _ = await self._run_git("rev-parse", base_commit)
            base_hash = base_hash_out.strip()
            head_hash = await self._head_hash_unlocked()
            if head_hash == base_hash:
                raise GitServiceError("所选区间内没有可压缩的提交")

            await self._run_git("reset", "--soft", base_hash)
            await self._run_git("add", "-A")
            rc_diff, _, _ = await self._run_git("diff", "--cached", "--quiet", check=False)
            if rc_diff == 0:
                raise GitServiceError("合并后的内容与基准节点完全一致，无需生成新里程碑")
            await self._run_git("commit", "-m", commit_msg)
            new_hash = await self._head_hash_unlocked()
            return SquashResponse(commit_hash=new_hash or "", message=commit_msg)

    # ------------------------------------------------------------------
    # Shadow Refs Auto-Checkpoint (refs/autosave/<branch>)
    # ------------------------------------------------------------------

    async def create_shadow_autosave(
        self,
        delta_plus: int = 0,
        delta_minus: int = 0,
        changed_files: list[str] | None = None,
    ) -> CheckpointResponse:
        """Write an isolated snapshot to refs/autosave/<branch> without touching HEAD or .git/index."""
        async with self._lock:
            branch = await self._current_branch_unlocked()
            if branch.startswith("detached@"):
                return CheckpointResponse(
                    kind="auto",
                    skipped=True,
                    message="游离状态跳过影子快照",
                )

            shadow_ref = f"{self.SHADOW_PREFIX}{branch}"

            with tempfile.TemporaryDirectory(prefix="storygit-shadow-") as tmpdir:
                temp_index = os.path.join(tmpdir, "index")
                env_override = {"GIT_INDEX_FILE": temp_index}

                await self._run_git("add", "-A", env_override=env_override)
                _, tree_out, _ = await self._run_git("write-tree", env_override=env_override)
                tree_hash = tree_out.strip()

            # Deduplicate against previous shadow snapshot, or against HEAD if first shadow
            has_shadow = await self._ref_exists_unlocked(shadow_ref)
            if has_shadow:
                _, prev_tree, _ = await self._run_git("rev-parse", "--verify", f"{shadow_ref}^{{tree}}")
                if prev_tree.strip() == tree_hash:
                    return CheckpointResponse(
                        kind="auto",
                        skipped=True,
                        message="内容与上次影子快照一致",
                    )
            else:
                head_hash = await self._head_hash_unlocked()
                if head_hash:
                    _, head_tree, _ = await self._run_git("rev-parse", "--verify", "HEAD^{tree}")
                    if head_tree.strip() == tree_hash:
                        return CheckpointResponse(
                            kind="auto",
                            skipped=True,
                            message="工作区与主分支一致，无需快照",
                        )

            # Determine parent commit for shadow chain
            commit_args = ["commit-tree", tree_hash]
            if has_shadow:
                _, prev_commit, _ = await self._run_git("rev-parse", shadow_ref)
                commit_args.extend(["-p", prev_commit.strip()])
            else:
                head_hash = await self._head_hash_unlocked()
                if head_hash:
                    commit_args.extend(["-p", head_hash])

            now_str = datetime.now().strftime("%H:%M")
            file_part = ""
            if changed_files:
                unique_names = list(dict.fromkeys(Path(f).name for f in changed_files))
                shown = ", ".join(unique_names[:2])
                if len(unique_names) > 2:
                    shown += f" 等{len(unique_names)}处"
                file_part = f" {shown}"

            if delta_plus or delta_minus:
                msg = f"[auto] {now_str} (+{delta_plus}字/-{delta_minus}字){file_part}"
            else:
                msg = f"[auto] {now_str} 自动快照{file_part}"

            _, commit_out, _ = await self._run_git(
                *commit_args,
                stdin_data=(msg + "\n").encode("utf-8"),
            )
            new_commit = commit_out.strip()
            await self._run_git("update-ref", shadow_ref, new_commit)

            return CheckpointResponse(
                kind="auto",
                commit_hash=new_commit,
                message=msg,
                skipped=False,
            )

    async def list_autosaves(self, branch: str | None = None, limit: int = 50) -> AutosaveListResponse:
        """Read snapshot history from refs/autosave/<branch>."""
        async with self._lock:
            target_branch = (branch or "").strip() or await self._current_branch_unlocked()
            shadow_ref = f"{self.SHADOW_PREFIX}{target_branch}"
            if not await self._ref_exists_unlocked(shadow_ref):
                return AutosaveListResponse(branch=target_branch, ref_name=shadow_ref, entries=[])

            rc, out, _ = await self._run_git(
                "log",
                shadow_ref,
                f"-n{max(1, min(limit, 200))}",
                "--name-only",
                "--format=%x1e%H%x1f%h%x1f%ct%x1f%cI%x1f%s%x1f",
                check=False,
            )
            entries: list[AutosaveEntry] = []
            if rc == 0 and out:
                for record in out.split("\x1e"):
                    if not record.strip():
                        continue
                    fields = record.split("\x1f")
                    if len(fields) < 6:
                        continue
                    full_h = fields[0].strip()
                    short_h = fields[1].strip()
                    ts_s = fields[2].strip()
                    iso_s = fields[3].strip()
                    subj = fields[4].strip()
                    files_raw = fields[5].splitlines()
                    files_changed = [f.strip() for f in files_raw if f.strip()]
                    # Stop if we walked back onto a non-[auto] base commit on refs/heads/*
                    if not subj.startswith("[auto]"):
                        break
                    entries.append(
                        AutosaveEntry(
                            hash=full_h,
                            short_hash=short_h,
                            timestamp=int(ts_s) if ts_s.isdigit() else 0,
                            date_iso=iso_s,
                            message=subj,
                            files_changed=files_changed,
                        )
                    )
            return AutosaveListResponse(branch=target_branch, ref_name=shadow_ref, entries=entries)

    async def restore_autosave(self, commit_hash: str, path: str | None = None) -> dict[str, str]:
        """Restore either one file or the entire workspace from a shadow snapshot without moving HEAD."""
        async with self._lock:
            rc, obj_type, _ = await self._run_git("cat-file", "-t", commit_hash, check=False)
            if rc != 0 or obj_type.strip() != "commit":
                raise GitServiceError(f"快照节点 {commit_hash} 不存在")

            if path:
                posix_path = _to_posix_relpath(path)
                content = await self._get_file_at_ref_unlocked(commit_hash, posix_path)
                target_file = (self.repo_path / posix_path).resolve()
                try:
                    target_file.relative_to(self.repo_path)
                except ValueError as exc:
                    raise GitServiceError("非法文件路径") from exc
                target_file.parent.mkdir(parents=True, exist_ok=True)
                target_file.write_text(content, encoding="utf-8", newline="\n")
                return {"restored": posix_path, "commit_hash": commit_hash}

            # Restore entire workspace from snapshot via isolated temporary index
            with tempfile.TemporaryDirectory(prefix="storygit-restore-") as tmpdir:
                temp_index = os.path.join(tmpdir, "index")
                env_override = {"GIT_INDEX_FILE": temp_index}
                await self._run_git("read-tree", commit_hash, env_override=env_override)
                await self._run_git("checkout-index", "-a", "-f", env_override=env_override)
            return {"restored": "*", "commit_hash": commit_hash}

    async def prune_expired_autosaves(self, retention_days: int = 14) -> list[str]:
        """Remove shadow refs whose latest snapshot is older than `retention_days`."""
        async with self._lock:
            cutoff = int(time.time()) - max(1, retention_days) * 86400
            rc, out, _ = await self._run_git(
                "for-each-ref",
                "--format=%(refname)%1f%(committerdate:unix)",
                self.SHADOW_PREFIX,
                check=False,
            )
            if rc != 0 or not out.strip():
                return []

            pruned: list[str] = []
            for line in out.splitlines():
                parts = line.split("\x1f")
                if len(parts) != 2:
                    continue
                refname, ts_s = parts[0].strip(), parts[1].strip()
                ts = int(ts_s) if ts_s.isdigit() else 0
                if ts and ts < cutoff:
                    await self._run_git("update-ref", "-d", refname, check=False)
                    pruned.append(refname)

            if pruned:
                await self._run_git("gc", "--auto", check=False)
            return pruned

    # ------------------------------------------------------------------
    # Stash (灵感草稿箱 / 暂存区)
    # ------------------------------------------------------------------

    async def list_stashes(self) -> list[StashEntry]:
        async with self._lock:
            rc, out, _ = await self._run_git(
                "stash",
                "list",
                "--format=%gd%x1f%ct%x1f%gs",
                check=False,
            )
            if rc != 0 or not out.strip():
                return []
            entries: list[StashEntry] = []
            for idx, line in enumerate(out.splitlines()):
                parts = line.split("\x1f")
                if len(parts) < 3:
                    continue
                ref_s, ts_s, msg = parts[0].strip(), parts[1].strip(), parts[2].strip()
                # Strip Git's automatic "On <branch>: " prefix for clean display
                cleaned_msg = re.sub(r"^On [^:]+:\s*", "", msg)
                entries.append(
                    StashEntry(
                        index=idx,
                        ref=ref_s,
                        message=cleaned_msg,
                        timestamp=int(ts_s) if ts_s.isdigit() else 0,
                    )
                )
            return entries

    async def create_stash(self, note: str) -> StashEntry:
        clean_note = note.strip() or f"临时灵感 {datetime.now().strftime('%H:%M')}"
        async with self._lock:
            dirty = await self._dirty_files_unlocked()
            if not dirty:
                raise GitServiceError("当前没有未提交的修改可暂存")
            await self._run_git("stash", "push", "-u", "-m", clean_note)
            return StashEntry(
                index=0,
                ref="stash@{0}",
                message=clean_note,
                timestamp=int(time.time()),
            )

    async def restore_stash(self, index: int, pop: bool = False) -> dict[str, str]:
        async with self._lock:
            subcmd = "pop" if pop else "apply"
            ref = f"stash@{{{index}}}"
            await self._run_git("stash", subcmd, ref)
            return {"status": subcmd, "ref": ref}

    async def drop_stash(self, index: int) -> dict[str, str]:
        async with self._lock:
            ref = f"stash@{{{index}}}"
            await self._run_git("stash", "drop", ref)
            return {"status": "dropped", "ref": ref}

    # ------------------------------------------------------------------
    # Diff Content & Git Notes
    # ------------------------------------------------------------------

    async def _get_file_at_ref_unlocked(self, ref: str, posix_path: str) -> str:
        if ref == "WORKTREE":
            full = (self.repo_path / posix_path).resolve()
            try:
                full.relative_to(self.repo_path)
            except ValueError:
                return ""
            if not full.is_file():
                return ""
            return full.read_text(encoding="utf-8", errors="replace")

        rc, out, _ = await self._run_git("show", f"{ref}:{posix_path}", check=False)
        return out if rc == 0 else ""

    async def get_diff_content(self, ref_a: str, ref_b: str, path: str) -> DiffContentResponse:
        posix_path = _to_posix_relpath(path)
        async with self._lock:
            content_a = await self._get_file_at_ref_unlocked(ref_a, posix_path)
            content_b = await self._get_file_at_ref_unlocked(ref_b, posix_path)
            return DiffContentResponse(
                ref_a=ref_a,
                ref_b=ref_b,
                path=posix_path,
                content_a=content_a,
                content_b=content_b,
            )

    async def get_commit_diff(self, commit_hash: str) -> str:
        async with self._lock:
            rc, out, _ = await self._run_git(
                "show",
                "--stat",
                "--patch",
                "--no-color",
                "--unified=2",
                commit_hash,
                check=False,
            )
            return out if rc == 0 else ""

    async def get_range_diff(
        self,
        ref_a: str,
        ref_b: str = "WORKTREE",
        path: str | None = None,
    ) -> str:
        async with self._lock:
            args = ["diff", "--no-color", "--unified=2", ref_a]
            if ref_b != "WORKTREE":
                args.append(ref_b)
            if path:
                args.extend(["--", _to_posix_relpath(path)])
            rc, out, _ = await self._run_git(*args, check=False)
            return out if rc == 0 else ""

    async def add_commit_note(self, commit_hash: str, note: str) -> None:
        """Attach an async summary note via `git notes add` without changing commit hash."""
        async with self._lock:
            await self._run_git("notes", "add", "-f", "-m", note.strip(), commit_hash)

    async def get_commit_note(self, commit_hash: str) -> str:
        async with self._lock:
            rc, out, _ = await self._run_git("notes", "show", commit_hash, check=False)
            return out.strip() if rc == 0 else ""
