"""Workspace file I/O, manifest.yaml management, starter bootstrapping, and export."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import yaml

from backend.schemas import (
    ChapterNode,
    CreateChapterRequest,
    CreateSceneRequest,
    CreateWorldDocRequest,
    FileReadResponse,
    FileWriteRequest,
    ManifestReorderRequest,
    SceneNode,
    VolumeNode,
    WorkspaceTreeResponse,
    WorldFileNode,
)
from backend.utils import (
    count_prose_words,
    normalize_newlines,
    parse_frontmatter,
    serialize_frontmatter,
    slugify_id,
)

DEFAULT_PROMPTS: dict[str, str] = {
    "baimiao_diagnosis.yaml": """id: baimiao_diagnosis
name: 白描 / 去油诊断
description: 检视当前段落是否存在过度修饰、说明文式心理描写或套话，给出精炼建议
icon: feather
include_world: false
include_diff: false
system_prompt: |
  你是一位克制、敏锐的中文长篇小说编辑，擅长以白描手法和电影感动作细节替代直白的心理总结。
  请勿直接改写整章，而是针对关键句指出问题并给出 1-2 个更凝练的改写备选。
user_prompt: |
  请对以下片段进行「白描 / 去油」诊断，按“原句问题 -> 改写建议”列出要点：

  {{target_text}}
""",
    "dialogue_action.yaml": """id: dialogue_action
name: 对话动作填充
description: 为纯对话段落补充符合人物性格的微动作、停顿与环境音细节
icon: message
include_world: true
include_diff: false
system_prompt: |
  你是一位中文文学编辑，擅长在人物对话间穿插自然的微动作、视线转移与空间环境细节，增强潜台词张力。
  请严格贴合给定的人物设定与场景氛围，输出可直接参考的修订版文本。
user_prompt: |
  【相关世界观与人物设定】
  {{world_context}}

  【待润色片段】
  {{target_text}}

  请保留对话原意，补充恰当的动作细节与节奏停顿，并输出修订后的段落。
""",
}

STARTER_MANIFEST = {
    "title": "未命名长篇手稿",
    "volumes": [
        {
            "id": "v01",
            "title": "第一卷 · 潮湿之夜",
            "chapters": [
                {
                    "id": "c01",
                    "title": "第一章 雨落之前",
                    "scenes": [
                        "s01_rainy_door",
                        "s02_tax_office",
                    ],
                }
            ],
        }
    ],
}

STARTER_SCENE_1 = """---
id: s01_rainy_door
title: 雨夜洗碗对峙
status: draft
tags: [林晚星, 周明砚, 主线]
---

厨房的白炽灯管微微发颤，水龙头开到最小，细细一道水柱撞在瓷盘边缘，溅起几乎听不见的碎响。

林晚星把最后一只碗倒扣进沥水架，指节上还挂着凉水珠。门廊那边传来钥匙试探着插进锁孔的声音——顿了半秒，又退回去，像是门外的人忽然犹豫了。

“进来吧，门没反锁。”她没有回头，声音平静得像在念一张过期的收据。

防盗门推开一道缝，雨气混着潮湿的柏油味立刻涌了进来。周明砚站在玄关阴影里，黑色风衣肩头湿得发亮，手里拎着一只牛皮纸档案袋。

“税务局那边，”他开口，嗓音比平时哑了一度，“明天上午十点前要补齐三年前的原始凭证。”
"""

STARTER_SCENE_2 = """---
id: s02_tax_office
title: 稽查处走廊
status: draft
tags: [林晚星, 市税务稽查处, 主线]
---

上午九点四十，稽查处三楼走廊的地砖被来往的雨伞滴出一串断断续续的水印。

林晚星在等候区的长椅上坐定，把牛皮纸袋平放在膝头，食指沿着封口折痕轻轻压了一遍。玻璃窗外，灰云低低地贴着对面写字楼的空调外机。
"""

STARTER_CHARACTER = """---
name: 林晚星
aliases: [晚星, 女一]
role: 主角
---

# 林晚星

- **性格底色**：克制、观察力敏锐、在压力下反而语速放慢。
- **行为习惯**：思考时会下意识抚平纸张折痕；习惯在厨房或雨夜复盘局势。
- **忌讳 / 防吃书提示**：对海鲜严重过敏；左手无名指外侧有一道旧疤；从不主动解释自己的动机。
"""

STARTER_FACTION = """---
name: 市税务稽查处
aliases: [稽查处, 税务局]
---

# 市税务稽查处

- **办公地点**：城南旧政务大楼三至五层，走廊常年有消毒水与旧档案纸的气味。
- **关键规则**：所有调档与补件必须经由双人签收，严禁私下借阅原始凭证。
"""

STARTER_NOTE = """---
name: 时间线与伏笔
aliases: [时间线, 伏笔]
---

# 核心伏笔与时间线

1. **三年前的原始凭证**：实际缺失的是第四季度的跨省运输单据，并非整年账目。
2. **雨夜钥匙停顿**：周明砚在门口停顿半秒，是因为他发现门锁有被撬动过的细微划痕。
"""


def _estimate_edit_magnitude(old_raw: str, new_raw: str, word_delta: int) -> tuple[int, int, int]:
    """Compute (delta_plus, delta_minus, edit_magnitude) between two text versions."""
    if word_delta > 0:
        return word_delta, 0, word_delta
    if word_delta < 0:
        return 0, -word_delta, -word_delta
    if old_raw == new_raw:
        return 0, 0, 0
    # Same word count but text changed (in-place revision): estimate changed slice length
    prefix = 0
    min_len = min(len(old_raw), len(new_raw))
    while prefix < min_len and old_raw[prefix] == new_raw[prefix]:
        prefix += 1
    suffix = 0
    while (
        suffix < (min_len - prefix)
        and old_raw[len(old_raw) - 1 - suffix] == new_raw[len(new_raw) - 1 - suffix]
    ):
        suffix += 1
    changed = max(len(old_raw), len(new_raw)) - prefix - suffix
    return changed, changed, changed


class WorkspaceService:
    """Manages local Markdown files, YAML frontmatter, manifest.yaml, and export."""

    WORLD_CATEGORIES = ("characters", "factions", "notes")

    def __init__(self, repo_path: Path) -> None:
        self.repo_path = repo_path.resolve()

    def resolve_safe_path(self, rel_path: str) -> Path:
        clean = rel_path.replace("\\", "/").lstrip("/")
        if (
            not clean
            or clean in (".git", ".storygit")
            or clean.startswith(".git/")
            or clean.startswith(".storygit/")
        ):
            raise ValueError(f"不允许访问系统保留路径: {rel_path}")
        full = (self.repo_path / clean).resolve()
        try:
            full.relative_to(self.repo_path)
        except ValueError as exc:
            raise ValueError(f"路径越界: {rel_path}") from exc
        return full

    def ensure_directory_structure(self) -> bool:
        """Create standard StoryGit folders, starter prompts, and sample files if empty.

        Returns True if starter manuscript files were newly seeded.
        """
        (self.repo_path / "scenes").mkdir(parents=True, exist_ok=True)
        for cat in self.WORLD_CATEGORIES:
            (self.repo_path / "world" / cat).mkdir(parents=True, exist_ok=True)

        prompts_dir = self.repo_path / ".storygit" / "prompts"
        prompts_dir.mkdir(parents=True, exist_ok=True)
        if not any(prompts_dir.glob("*.yaml")):
            for fname, content in DEFAULT_PROMPTS.items():
                (prompts_dir / fname).write_text(content, encoding="utf-8", newline="\n")

        manifest_path = self.repo_path / "manifest.yaml"
        existing_scenes = list((self.repo_path / "scenes").glob("*.md"))
        if not manifest_path.exists() and not existing_scenes:
            manifest_path.write_text(
                yaml.safe_dump(STARTER_MANIFEST, allow_unicode=True, sort_keys=False),
                encoding="utf-8", newline="\n",
            )
            (self.repo_path / "scenes" / "s01_rainy_door.md").write_text(
                STARTER_SCENE_1, encoding="utf-8", newline="\n"
            )
            (self.repo_path / "scenes" / "s02_tax_office.md").write_text(
                STARTER_SCENE_2, encoding="utf-8", newline="\n"
            )
            (self.repo_path / "world" / "characters" / "林晚星.md").write_text(
                STARTER_CHARACTER, encoding="utf-8", newline="\n"
            )
            (self.repo_path / "world" / "factions" / "市税务稽查处.md").write_text(
                STARTER_FACTION, encoding="utf-8", newline="\n"
            )
            (self.repo_path / "world" / "notes" / "时间线与伏笔.md").write_text(
                STARTER_NOTE, encoding="utf-8", newline="\n"
            )
            return True

        if not manifest_path.exists():
            # Build manifest from any existing scenes
            scene_ids = [p.stem for p in sorted(existing_scenes)]
            auto_manifest = {
                "title": self.repo_path.name,
                "volumes": [
                    {
                        "id": "v01",
                        "title": "第一卷",
                        "chapters": [
                            {
                                "id": "c01",
                                "title": "第一章",
                                "scenes": scene_ids,
                            }
                        ],
                    }
                ],
            }
            manifest_path.write_text(
                yaml.safe_dump(auto_manifest, allow_unicode=True, sort_keys=False),
                encoding="utf-8", newline="\n",
            )
        return False

    def _load_manifest_raw(self) -> dict[str, Any]:
        manifest_path = self.repo_path / "manifest.yaml"
        if not manifest_path.exists():
            return {"title": self.repo_path.name, "volumes": []}
        try:
            data = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except yaml.YAMLError:
            pass
        return {"title": self.repo_path.name, "volumes": []}

    def _save_manifest_raw(self, data: dict[str, Any]) -> None:
        manifest_path = self.repo_path / "manifest.yaml"
        content = yaml.safe_dump(data, allow_unicode=True, sort_keys=False)
        manifest_path.write_text(normalize_newlines(content), encoding="utf-8", newline="\n")

    def _build_scene_node(self, entry: str | dict[str, Any]) -> SceneNode:
        if isinstance(entry, dict):
            scene_id = str(entry.get("id") or "")
            raw_path = str(entry.get("path") or (f"scenes/{scene_id}.md" if scene_id else ""))
        else:
            s = str(entry).strip()
            if s.endswith(".md"):
                raw_path = s if "/" in s else f"scenes/{s}"
                scene_id = Path(s).stem
            else:
                scene_id = s
                raw_path = f"scenes/{s}.md"

        rel_path = raw_path.replace("\\", "/")
        full_path = self.repo_path / rel_path
        if not full_path.is_file():
            return SceneNode(
                id=scene_id or Path(rel_path).stem,
                path=rel_path,
                title=scene_id or Path(rel_path).stem,
                status="draft",
                tags=[],
                word_count=0,
                exists=False,
            )

        raw = full_path.read_text(encoding="utf-8", errors="replace")
        fm, _, _ = parse_frontmatter(raw)
        title = str(fm.get("title") or scene_id or full_path.stem)
        status = str(fm.get("status") or "draft")
        raw_tags = fm.get("tags")
        tags = [str(t) for t in raw_tags] if isinstance(raw_tags, list) else []
        return SceneNode(
            id=str(fm.get("id") or scene_id or full_path.stem),
            path=rel_path,
            title=title,
            status=status,
            tags=tags,
            word_count=count_prose_words(raw),
            exists=True,
        )

    def get_workspace_tree(self) -> WorkspaceTreeResponse:
        manifest = self._load_manifest_raw()
        referenced_paths: set[str] = set()
        volumes: list[VolumeNode] = []
        total_words = 0

        for v_idx, v in enumerate(manifest.get("volumes") or []):
            if not isinstance(v, dict):
                continue
            chapters: list[ChapterNode] = []
            for c_idx, ch in enumerate(v.get("chapters") or []):
                if not isinstance(ch, dict):
                    continue
                scenes: list[SceneNode] = []
                for sc in ch.get("scenes") or []:
                    node = self._build_scene_node(sc)
                    referenced_paths.add(node.path)
                    total_words += node.word_count
                    scenes.append(node)
                chapters.append(
                    ChapterNode(
                        id=str(ch.get("id") or f"c{c_idx + 1:02d}"),
                        title=str(ch.get("title") or f"第{c_idx + 1}章"),
                        scenes=scenes,
                    )
                )
            volumes.append(
                VolumeNode(
                    id=str(v.get("id") or f"v{v_idx + 1:02d}"),
                    title=str(v.get("title") or f"第{v_idx + 1}卷"),
                    chapters=chapters,
                )
            )

        # Detect any scene files on disk not listed in manifest.yaml
        orphan_scenes: list[SceneNode] = []
        scenes_dir = self.repo_path / "scenes"
        if scenes_dir.is_dir():
            for md_file in sorted(scenes_dir.rglob("*.md")):
                rel = md_file.relative_to(self.repo_path).as_posix()
                if rel not in referenced_paths:
                    node = self._build_scene_node(rel)
                    total_words += node.word_count
                    orphan_scenes.append(node)

        # Scan world/ directory
        world_tree: dict[str, list[WorldFileNode]] = {cat: [] for cat in self.WORLD_CATEGORIES}
        world_dir = self.repo_path / "world"
        if world_dir.is_dir():
            for sub in sorted(world_dir.iterdir()):
                if sub.is_dir():
                    cat = sub.name
                    world_tree.setdefault(cat, [])
                    for md_file in sorted(sub.rglob("*.md")):
                        raw = md_file.read_text(encoding="utf-8", errors="replace")
                        fm, body, _ = parse_frontmatter(raw)
                        title = str(fm.get("name") or fm.get("title") or "").strip()
                        if not title:
                            m = re.search(r"^#\s+(.+)$", body, re.MULTILINE)
                            title = m.group(1).strip() if m else md_file.stem
                        world_tree[cat].append(
                            WorldFileNode(
                                name=md_file.name,
                                title=title,
                                path=md_file.relative_to(self.repo_path).as_posix(),
                                category=cat,
                                word_count=count_prose_words(raw),
                            )
                        )

        return WorkspaceTreeResponse(
            repo_name=self.repo_path.name,
            repo_path=str(self.repo_path),
            title=str(manifest.get("title") or self.repo_path.name),
            volumes=volumes,
            orphan_scenes=orphan_scenes,
            world=world_tree,
            total_word_count=total_words,
        )

    def read_file(self, rel_path: str) -> FileReadResponse:
        full_path = self.resolve_safe_path(rel_path)
        if not full_path.is_file():
            raise FileNotFoundError(f"文件不存在: {rel_path}")
        raw = normalize_newlines(full_path.read_text(encoding="utf-8", errors="replace"))
        fm, body, has_fm = parse_frontmatter(raw)
        return FileReadResponse(
            path=full_path.relative_to(self.repo_path).as_posix(),
            raw=raw,
            body=body,
            frontmatter=fm,
            has_frontmatter=has_fm,
            word_count=count_prose_words(raw),
            mtime=full_path.stat().st_mtime,
        )

    def write_file(self, req: FileWriteRequest) -> tuple[str, int, int, int, int]:
        """Write file to disk with LF endings.

        Returns (posix_path, new_word_count, delta_plus, delta_minus, edit_magnitude).
        """
        full_path = self.resolve_safe_path(req.path)
        old_raw = ""
        old_words = 0
        if full_path.is_file():
            old_raw = normalize_newlines(full_path.read_text(encoding="utf-8", errors="replace"))
            old_words = count_prose_words(old_raw)

        if req.raw is not None:
            new_raw = normalize_newlines(req.raw)
        elif req.body is not None:
            if req.frontmatter is not None:
                new_raw = serialize_frontmatter(req.frontmatter, req.body)
            else:
                # Preserve existing frontmatter if present
                existing_fm, _, has_fm = parse_frontmatter(old_raw)
                if has_fm:
                    new_raw = serialize_frontmatter(existing_fm, req.body)
                else:
                    new_raw = normalize_newlines(req.body)
        else:
            raise ValueError("必须提供 raw 或 body 内容")

        full_path.parent.mkdir(parents=True, exist_ok=True)
        full_path.write_text(new_raw, encoding="utf-8", newline="\n")

        new_words = count_prose_words(new_raw)
        word_delta = new_words - old_words
        delta_plus, delta_minus, magnitude = _estimate_edit_magnitude(old_raw, new_raw, word_delta)
        posix_path = full_path.relative_to(self.repo_path).as_posix()
        return posix_path, new_words, delta_plus, delta_minus, magnitude

    def create_scene(self, req: CreateSceneRequest) -> SceneNode:
        scenes_dir = self.repo_path / "scenes"
        scenes_dir.mkdir(parents=True, exist_ok=True)

        existing_count = len(list(scenes_dir.glob("*.md")))
        base_id = slugify_id(req.scene_id or f"s{existing_count + 1:02d}_{req.title}", prefix="scene")
        scene_id = base_id
        suffix = 1
        while (scenes_dir / f"{scene_id}.md").exists():
            suffix += 1
            scene_id = f"{base_id}_{suffix}"

        fm = {
            "id": scene_id,
            "title": req.title.strip() or scene_id,
            "status": "draft",
            "tags": req.tags,
        }
        content = serialize_frontmatter(fm, req.initial_body or "")
        file_path = scenes_dir / f"{scene_id}.md"
        file_path.write_text(content, encoding="utf-8", newline="\n")

        # Register into manifest.yaml
        manifest = self._load_manifest_raw()
        volumes = manifest.setdefault("volumes", [])
        if not volumes:
            volumes.append({"id": "v01", "title": "第一卷", "chapters": []})

        target_vol = volumes[0]
        if req.volume_id:
            for v in volumes:
                if v.get("id") == req.volume_id:
                    target_vol = v
                    break

        chapters = target_vol.setdefault("chapters", [])
        if not chapters:
            chapters.append({"id": "c01", "title": "第一章", "scenes": []})

        target_ch = chapters[-1]
        if req.chapter_id:
            for ch in chapters:
                if ch.get("id") == req.chapter_id:
                    target_ch = ch
                    break

        target_ch.setdefault("scenes", []).append(scene_id)
        self._save_manifest_raw(manifest)
        return self._build_scene_node(scene_id)

    def create_chapter(self, req: CreateChapterRequest) -> dict[str, Any]:
        manifest = self._load_manifest_raw()
        volumes = manifest.setdefault("volumes", [])
        if not volumes:
            volumes.append({"id": "v01", "title": "第一卷", "chapters": []})

        target_vol = volumes[0]
        if req.volume_id:
            for v in volumes:
                if v.get("id") == req.volume_id:
                    target_vol = v
                    break

        chapters = target_vol.setdefault("chapters", [])
        ch_id = f"c{len(chapters) + 1:02d}"
        existing_ids = {c.get("id") for c in chapters}
        counter = len(chapters) + 1
        while ch_id in existing_ids:
            counter += 1
            ch_id = f"c{counter:02d}"

        new_ch = {"id": ch_id, "title": req.title.strip() or f"第{counter}章", "scenes": []}
        chapters.append(new_ch)
        self._save_manifest_raw(manifest)
        return new_ch

    def create_world_doc(self, req: CreateWorldDocRequest) -> WorldFileNode:
        cat_dir = self.repo_path / "world" / req.category
        cat_dir.mkdir(parents=True, exist_ok=True)
        base = slugify_id(req.slug or req.title, prefix=req.category)
        fname = f"{base}.md"
        idx = 1
        while (cat_dir / fname).exists():
            idx += 1
            fname = f"{base}_{idx}.md"

        fm = {"name": req.title.strip() or base, "aliases": []}
        body = req.initial_body.strip() or f"# {req.title.strip() or base}\n\n"
        content = serialize_frontmatter(fm, body)
        target = cat_dir / fname
        target.write_text(content, encoding="utf-8", newline="\n")

        return WorldFileNode(
            name=fname,
            title=req.title.strip() or base,
            path=target.relative_to(self.repo_path).as_posix(),
            category=req.category,
            word_count=count_prose_words(content),
        )

    def delete_file(self, rel_path: str) -> None:
        full_path = self.resolve_safe_path(rel_path)
        if not full_path.is_file():
            raise FileNotFoundError(f"文件不存在: {rel_path}")
        posix_path = full_path.relative_to(self.repo_path).as_posix()
        stem = full_path.stem
        full_path.unlink()

        # Remove from manifest.yaml if it was a scene
        if posix_path.startswith("scenes/"):
            manifest = self._load_manifest_raw()
            changed = False
            for vol in manifest.get("volumes") or []:
                for ch in vol.get("chapters") or []:
                    old_scenes = ch.get("scenes") or []
                    new_scenes = []
                    for sc in old_scenes:
                        if isinstance(sc, str) and sc in (stem, posix_path, full_path.name):
                            changed = True
                            continue
                        if isinstance(sc, dict) and (
                            sc.get("id") == stem or sc.get("path") == posix_path
                        ):
                            changed = True
                            continue
                        new_scenes.append(sc)
                    ch["scenes"] = new_scenes
            if changed:
                self._save_manifest_raw(manifest)

    def reorder_manifest(self, req: ManifestReorderRequest) -> WorkspaceTreeResponse:
        manifest = self._load_manifest_raw()
        if req.title is not None:
            manifest["title"] = req.title.strip() or manifest.get("title", self.repo_path.name)
        manifest["volumes"] = req.volumes
        self._save_manifest_raw(manifest)
        return self.get_workspace_tree()

    def export_manuscript(
        self,
        scope: str = "book",
        path: str | None = None,
        fmt: str = "md",
        strip_frontmatter: bool = True,
    ) -> tuple[str, str]:
        """Export either a single file or the full book in manifest.yaml order."""
        fmt_clean = "txt" if fmt.lower() == "txt" else "md"

        if scope == "file" and path:
            file_data = self.read_file(path)
            stem = Path(path).stem
            title = str(file_data.frontmatter.get("title") or stem)
            body = file_data.body.strip() if strip_frontmatter else file_data.raw.strip()
            if fmt_clean == "txt":
                out = f"{title}\n\n{body}\n"
            else:
                out = f"# {title}\n\n{body}\n" if strip_frontmatter else body + "\n"
            return f"{slugify_id(title)}.{fmt_clean}", out

        tree = self.get_workspace_tree()
        chunks: list[str] = []
        if fmt_clean == "md":
            chunks.append(f"# {tree.title}\n")
        else:
            chunks.append(f"{tree.title}\n{'=' * len(tree.title) * 2}\n")

        for vol in tree.volumes:
            chunks.append(f"\n## {vol.title}\n" if fmt_clean == "md" else f"\n【{vol.title}】\n")
            for ch in vol.chapters:
                chunks.append(f"\n### {ch.title}\n" if fmt_clean == "md" else f"\n{ch.title}\n")
                for sc in ch.scenes:
                    if not sc.exists:
                        continue
                    fdata = self.read_file(sc.path)
                    body = fdata.body.strip() if strip_frontmatter else fdata.raw.strip()
                    if fmt_clean == "md":
                        chunks.append(f"\n#### {sc.title}\n\n{body}\n")
                    else:
                        chunks.append(f"\n—— {sc.title} ——\n\n{body}\n")

        filename = f"{slugify_id(tree.title)}.{fmt_clean}"
        return filename, "\n".join(chunks).strip() + "\n"
