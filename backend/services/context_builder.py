"""Structured context packer for LLM hooks: scene prose + Git diff + matched world cards."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

from backend.services.git_service import GitService
from backend.utils import parse_frontmatter


@dataclass
class WorldCardMatch:
    path: str
    title: str
    category: str
    content: str
    matched_terms: list[str] = field(default_factory=list)


@dataclass
class BuiltContext:
    scene_path: str
    scene_title: str
    scene_body: str
    selected_text: str
    world_cards: list[WorldCardMatch]
    diff_text: str

    @property
    def target_text(self) -> str:
        return self.selected_text.strip() or self.scene_body.strip()

    def render_world_context(self) -> str:
        if not self.world_cards:
            return "（当前场景未命中世界观设定卡）"
        blocks: list[str] = []
        for card in self.world_cards:
            blocks.append(f"### [{card.category}] {card.title} ({card.path})\n{card.content.strip()}")
        return "\n\n".join(blocks)


def _extract_card_keywords(md_file: Path, fm: dict, body: str) -> tuple[str, list[str]]:
    terms: list[str] = []
    title = str(fm.get("name") or fm.get("title") or "").strip()
    if not title:
        m = re.search(r"^#\s+(.+)$", body, re.MULTILINE)
        title = m.group(1).strip() if m else md_file.stem

    for candidate in (title, md_file.stem):
        if candidate and len(candidate) >= 2:
            terms.append(candidate)
            for token in re.split(r"[_\-\s·/]+", candidate):
                if len(token) >= 2:
                    terms.append(token)

    aliases = fm.get("aliases")
    if isinstance(aliases, list):
        for alias in aliases:
            s = str(alias).strip()
            if len(s) >= 2:
                terms.append(s)
    elif isinstance(aliases, str) and len(aliases.strip()) >= 2:
        terms.append(aliases.strip())

    # Deduplicate preserving order
    unique = list(dict.fromkeys(terms))
    return title, unique


async def build_llm_context(
    repo_path: Path,
    git_service: GitService,
    scene_path: str,
    selected_text: str = "",
    include_world: bool = True,
    include_diff: bool = False,
    diff_ref_a: str | None = None,
    diff_ref_b: str | None = None,
    max_world_chars: int = 8000,
) -> BuiltContext:
    """Gather scene body, optional selected text, matched world/ entries, and optional Git diff."""
    full_scene = (repo_path / scene_path).resolve()
    raw_scene = full_scene.read_text(encoding="utf-8", errors="replace") if full_scene.is_file() else ""
    fm, body, _ = parse_frontmatter(raw_scene)
    scene_title = str(fm.get("title") or full_scene.stem)
    scene_tags = [str(t) for t in (fm.get("tags") or [])] if isinstance(fm.get("tags"), list) else []

    search_haystack = "\n".join([scene_title, " ".join(scene_tags), selected_text, body])

    matched_cards: list[WorldCardMatch] = []
    if include_world:
        world_dir = repo_path / "world"
        if world_dir.is_dir():
            scored: list[tuple[int, WorldCardMatch]] = []
            for md_file in sorted(world_dir.rglob("*.md")):
                rel = md_file.relative_to(repo_path).as_posix()
                cat = md_file.parent.name
                card_raw = md_file.read_text(encoding="utf-8", errors="replace")
                card_fm, card_body, _ = parse_frontmatter(card_raw)
                title, keywords = _extract_card_keywords(md_file, card_fm, card_body)
                hits = [kw for kw in keywords if kw in search_haystack]
                if hits:
                    # Prefer cards explicitly listed in scene frontmatter tags
                    tag_bonus = 5 if any(kw in scene_tags for kw in hits) else 0
                    score = len(hits) + tag_bonus
                    scored.append(
                        (
                            score,
                            WorldCardMatch(
                                path=rel,
                                title=title,
                                category=cat,
                                content=card_body.strip()[:2000],
                                matched_terms=hits,
                            ),
                        )
                    )
            scored.sort(key=lambda item: item[0], reverse=True)
            total_chars = 0
            for _, card in scored[:8]:
                if total_chars + len(card.content) > max_world_chars:
                    break
                matched_cards.append(card)
                total_chars += len(card.content)

    diff_text = ""
    if include_diff:
        ref_a = diff_ref_a or "HEAD"
        ref_b = diff_ref_b or "WORKTREE"
        diff_text = await git_service.get_range_diff(ref_a, ref_b, path=scene_path)
        if len(diff_text) > 6000:
            diff_text = diff_text[:6000] + "\n...（Diff 已截断）"

    return BuiltContext(
        scene_path=scene_path,
        scene_title=scene_title,
        scene_body=body,
        selected_text=selected_text,
        world_cards=matched_cards,
        diff_text=diff_text,
    )
