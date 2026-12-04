"""Regression tests for workspace file I/O: LF enforcement and starter bootstrapping."""

from __future__ import annotations

from pathlib import Path

from backend.schemas import (
    CreateSceneRequest,
    CreateWorldDocRequest,
    FileWriteRequest,
)
from backend.services.workspace_service import WorkspaceService
from backend.utils import count_prose_words, parse_frontmatter


def _assert_lf(path: Path) -> None:
    data = path.read_bytes()
    assert b"\r\n" not in data, f"{path} contains CRLF"
    assert b"\r" not in data, f"{path} contains lone CR"


def test_bootstrap_and_writes_use_lf(tmp_path: Path) -> None:
    ws = WorkspaceService(tmp_path)
    assert ws.ensure_directory_structure() is True

    for rel in (
        "manifest.yaml",
        "scenes/s01_rainy_door.md",
        "scenes/s02_tax_office.md",
        "world/characters/林晚星.md",
        "world/factions/市税务稽查处.md",
        "world/notes/时间线与伏笔.md",
        ".storygit/prompts/baimiao_diagnosis.yaml",
    ):
        _assert_lf(tmp_path / rel)

    # Editing an existing file must keep LF and preserve frontmatter
    ws.write_file(
        FileWriteRequest(
            path="scenes/s01_rainy_door.md",
            body="第一段。\n\n第二段。\n",
        )
    )
    scene_file = tmp_path / "scenes" / "s01_rainy_door.md"
    _assert_lf(scene_file)
    fm, body, has_fm = parse_frontmatter(scene_file.read_text(encoding="utf-8"))
    assert has_fm is True
    assert fm["id"] == "s01_rainy_door"
    assert "第一段" in body

    # Newly created scenes and world docs must be LF as well
    scene = ws.create_scene(CreateSceneRequest(title="中文场次", initial_body="开场\n\n继续\n"))
    _assert_lf(tmp_path / scene.path)

    world = ws.create_world_doc(
        CreateWorldDocRequest(category="characters", title="中文角色", initial_body="人设\n")
    )
    _assert_lf(tmp_path / world.path)

    # manifest rewrite also stays LF
    _assert_lf(tmp_path / "manifest.yaml")


def test_frontmatter_and_cjk_word_count() -> None:
    raw = "---\ntitle: 测试\nstatus: draft\n---\n\n# 标题\n\n林晚星说：hello world。\n"
    fm, body, has_fm = parse_frontmatter(raw)
    assert has_fm and fm["title"] == "测试"
    assert "hello world" in body
    # CJK punctuation and Markdown heading markers are excluded
    assert count_prose_words(raw) == 8
