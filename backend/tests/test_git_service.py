"""Unit tests for GitService covering Chinese filenames, dirty branch switches,
Shadow Refs autosave, retroactive branching, soft-archiving, and stashes."""

from __future__ import annotations

from pathlib import Path
import pytest

from backend.services.git_service import GitService, GitServiceError


@pytest.fixture
async def git_repo(tmp_path: Path) -> GitService:
    svc = GitService(tmp_path)
    await svc.ensure_repo(author_name="测试作者", author_email="test@storygit.local")
    # Seed initial milestone commit
    scenes_dir = tmp_path / "scenes"
    scenes_dir.mkdir(parents=True, exist_ok=True)
    (scenes_dir / "第一章_雨夜对峙.md").write_text(
        "---\nid: s01\ntitle: 雨夜对峙\nstatus: draft\n---\n\n雨点砸在铁皮檐上。\n",
        encoding="utf-8",
    )
    res = await svc.create_milestone("初始化手稿")
    assert not res.skipped
    assert res.commit_hash
    return svc


@pytest.mark.asyncio
async def test_chinese_filenames_and_git_config(git_repo: GitService) -> None:
    """Chinese paths must never be octal-escaped and local UTF-8/LF config must be enforced."""
    _, qp, _ = await git_repo._run_git("config", "--local", "core.quotepath")
    _, crlf, _ = await git_repo._run_git("config", "--local", "core.autocrlf")
    assert qp.strip() == "false"
    assert crlf.strip() == "false"

    cn_file = git_repo.repo_path / "world" / "characters" / "林晚星_人物卡.md"
    cn_file.parent.mkdir(parents=True, exist_ok=True)
    cn_file.write_text("# 林晚星\n性格沉静，习惯在雨夜复盘。\n", encoding="utf-8")

    status = await git_repo.get_status()
    assert status.is_dirty is True
    assert "world/characters/林晚星_人物卡.md" in status.dirty_files

    cp = await git_repo.create_milestone("补充林晚星设定")
    assert cp.commit_hash is not None
    await git_repo.add_commit_note(cp.commit_hash, "新增主角林晚星的核心人物卡")
    note = await git_repo.get_commit_note(cp.commit_hash)
    assert note == "新增主角林晚星的核心人物卡"

    diff = await git_repo.get_diff_content("HEAD~1", "HEAD", "world/characters/林晚星_人物卡.md")
    assert diff.content_a == ""
    assert "林晚星" in diff.content_b


@pytest.mark.asyncio
async def test_dirty_worktree_safe_branch_switch_and_wip_absorption(git_repo: GitService) -> None:
    """Switching branches with dirty files must silently save [wip], and the next milestone absorbs it."""
    scene = git_repo.repo_path / "scenes" / "第一章_雨夜对峙.md"
    # Create an alternate branch first
    await git_repo.branch_action("create", "if/冷战线")
    await git_repo.branch_action("switch", "main")

    # Dirty working tree on main
    scene.write_text(
        "---\nid: s01\ntitle: 雨夜对峙\nstatus: draft\n---\n\n雨点砸在铁皮檐上，她没有回头。\n",
        encoding="utf-8",
    )
    status_before = await git_repo.get_status()
    assert status_before.is_dirty is True

    # Switch to parallel branch without error
    res = await git_repo.branch_action("switch", "if/冷战线")
    assert res["branch"] == "if/冷战线"
    assert res["wip_created"] is True

    # Switch back to main: HEAD should be [wip]
    await git_repo.branch_action("switch", "main")
    status_back = await git_repo.get_status()
    assert status_back.head_is_wip is True
    assert "她没有回头" in scene.read_text(encoding="utf-8")

    # Save a milestone: it should absorb the [wip] node cleanly
    graph_before = await git_repo.get_graph()
    commits_before = len(graph_before.commits)

    ms = await git_repo.create_milestone("第一场定稿")
    assert ms.absorbed_wip is True
    assert not ms.skipped

    graph_after = await git_repo.get_graph()
    assert len(graph_after.commits) == commits_before
    assert graph_after.commits[0].kind == "milestone"
    assert not any(c.kind == "wip" for c in graph_after.commits)


@pytest.mark.asyncio
async def test_shadow_refs_autosave_isolation_and_restore(git_repo: GitService) -> None:
    """Shadow autosaves must live under refs/autosave/<branch>, never moving HEAD or .git/index."""
    scene = git_repo.repo_path / "scenes" / "第一章_雨夜对峙.md"
    head_before = (await git_repo.get_status()).head_hash

    scene.write_text("草稿版本 A：窗外雷声滚滚。\n", encoding="utf-8")
    snap1 = await git_repo.create_shadow_autosave(
        delta_plus=12, delta_minus=0, changed_files=["scenes/第一章_雨夜对峙.md"]
    )
    assert not snap1.skipped
    assert snap1.commit_hash

    # Repeating with unchanged worktree should skip
    snap_dup = await git_repo.create_shadow_autosave(delta_plus=0, delta_minus=0)
    assert snap_dup.skipped is True

    # HEAD must remain untouched and graph must stay clean (no [auto] in refs/heads/*)
    status = await git_repo.get_status()
    assert status.head_hash == head_before
    assert status.is_dirty is True
    graph = await git_repo.get_graph()
    assert not any(c.kind == "auto" for c in graph.commits)

    # Modify further and verify restore of snapshot 1
    scene.write_text("草稿版本 B：彻底改写后的段落。\n", encoding="utf-8")
    autosaves = await git_repo.list_autosaves("main")
    assert len(autosaves.entries) == 1
    assert autosaves.entries[0].hash == snap1.commit_hash

    await git_repo.restore_autosave(snap1.commit_hash, path="scenes/第一章_雨夜对峙.md")
    assert "草稿版本 A" in scene.read_text(encoding="utf-8")
    assert (await git_repo.get_status()).head_hash == head_before


@pytest.mark.asyncio
async def test_retroactive_branching_with_dirty_worktree(git_repo: GitService) -> None:
    """Retroactive branching peels post-base commits & dirty edits onto if/<name> and rewinds main."""
    scene = git_repo.repo_path / "scenes" / "第一章_雨夜对峙.md"
    base_hash = (await git_repo.get_status()).head_hash
    assert base_hash is not None

    # Write a milestone on main that later goes off-track
    scene.write_text("跑偏版本第一段。\n", encoding="utf-8")
    await git_repo.create_milestone("尝试激进转折")

    # Add even more uncommitted work
    scene.write_text("跑偏版本第一段。\n跑偏版本第二段（尚未保存里程碑）。\n", encoding="utf-8")

    retro = await git_repo.retro_branch(base_commit=base_hash, new_branch="激进线")
    assert retro.original_branch == "main"
    assert retro.new_branch == "if/激进线"

    # Now on if/激进线 with all off-track content preserved
    status_new = await git_repo.get_status()
    assert status_new.branch == "if/激进线"
    assert "跑偏版本第二段" in scene.read_text(encoding="utf-8")

    # Switch back to main: main must be cleanly rolled back to base_hash
    await git_repo.branch_action("switch", "main")
    status_main = await git_repo.get_status()
    assert status_main.head_hash == base_hash
    assert "雨点砸在铁皮檐上" in scene.read_text(encoding="utf-8")


@pytest.mark.asyncio
async def test_prune_expired_autosaves(git_repo: GitService) -> None:
    """Shadow refs older than the retention window must be deleted; fresh ones kept."""
    scene = git_repo.repo_path / "scenes" / "第一章_雨夜对峙.md"
    scene.write_text("快照内容。\n", encoding="utf-8")
    snap = await git_repo.create_shadow_autosave(delta_plus=4)
    assert not snap.skipped

    # Rewrite the shadow ref to an identical tree but with an ancient committer date
    _, tree, _ = await git_repo._run_git("rev-parse", f"{snap.commit_hash}^{{tree}}")
    old_env = {
        "GIT_AUTHOR_DATE": "2020-01-01T00:00:00+0800",
        "GIT_COMMITTER_DATE": "2020-01-01T00:00:00+0800",
    }
    _, old_out, _ = await git_repo._run_git(
        "commit-tree",
        tree.strip(),
        stdin_data=b"[auto] old snapshot\n",
        env_override=old_env,
    )
    old_hash = old_out.strip()
    await git_repo._run_git("update-ref", "refs/autosave/main", old_hash)

    pruned = await git_repo.prune_expired_autosaves(retention_days=1)
    assert "refs/autosave/main" in pruned
    assert not await git_repo._ref_exists_unlocked("refs/autosave/main")

    # A fresh snapshot survives pruning
    scene.write_text("新的快照内容。\n", encoding="utf-8")
    fresh = await git_repo.create_shadow_autosave(delta_plus=6)
    assert not fresh.skipped
    assert await git_repo.prune_expired_autosaves(retention_days=1) == []
    assert await git_repo._ref_exists_unlocked("refs/autosave/main")


@pytest.mark.asyncio
async def test_soft_archive_and_stash(git_repo: GitService) -> None:
    """Deleting a branch must soft-archive to archive/*; stashes store and restore Chinese notes."""
    await git_repo.branch_action("create", "if/废案")
    res = await git_repo.branch_action("archive", "if/废案")
    assert str(res["archived_name"]).startswith("archive/if/废案-")

    graph = await git_repo.get_graph()
    assert any(b.name == res["archived_name"] for b in graph.archived_branches)

    with pytest.raises(GitServiceError):
        await git_repo.branch_action("archive", "main")

    # Stash workflow
    scene = git_repo.repo_path / "scenes" / "第一章_雨夜对峙.md"
    scene.write_text("临时闪现的雨夜独白灵感。\n", encoding="utf-8")
    await git_repo.create_stash("雨夜独白灵感")
    assert (await git_repo.get_status()).is_dirty is False

    stashes = await git_repo.list_stashes()
    assert len(stashes) == 1
    assert "雨夜独白灵感" in stashes[0].message

    await git_repo.restore_stash(0, pop=True)
    assert "临时闪现的雨夜独白灵感" in scene.read_text(encoding="utf-8")
