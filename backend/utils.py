"""Markdown frontmatter parsing, serialization, and CJK-aware word counting."""

from __future__ import annotations

import re
from typing import Any

import yaml

_FRONTMATTER_RE = re.compile(
    r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)",
    re.DOTALL,
)

# Markdown syntax stripping patterns for accurate Chinese + English word count
_CODE_BLOCK_RE = re.compile(r"```.*?```", re.DOTALL)
_INLINE_CODE_RE = re.compile(r"`[^`]*`")
_IMAGE_RE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_MD_SYMBOLS_RE = re.compile(r"(^|\n)\s{0,3}(?:#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)")
_EMPHASIS_RE = re.compile(r"[*_~]+")
_CJK_CHAR_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]")
_CJK_ONLY_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
_LATIN_WORD_RE = re.compile(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*")


def normalize_newlines(text: str) -> str:
    """Enforce LF line endings across all platforms."""
    return text.replace("\r\n", "\n").replace("\r", "\n")


def parse_frontmatter(raw: str) -> tuple[dict[str, Any], str, bool]:
    """Split YAML frontmatter from Markdown body.

    Returns (frontmatter_dict, body_text, has_frontmatter).
    """
    normalized = normalize_newlines(raw)
    match = _FRONTMATTER_RE.match(normalized)
    if not match:
        return {}, normalized, False

    yaml_text = match.group(1)
    body = normalized[match.end():]
    try:
        parsed = yaml.safe_load(yaml_text)
        if not isinstance(parsed, dict):
            parsed = {}
    except yaml.YAMLError:
        parsed = {}
    return parsed, body, True


def serialize_frontmatter(frontmatter: dict[str, Any], body: str) -> str:
    """Serialize frontmatter dict and body back into canonical LF Markdown."""
    clean_body = normalize_newlines(body)
    if not frontmatter:
        return clean_body
    yaml_str = yaml.safe_dump(
        frontmatter,
        allow_unicode=True,
        sort_keys=False,
        default_flow_style=False,
    ).strip()
    if clean_body and not clean_body.startswith("\n"):
        return f"---\n{yaml_str}\n---\n\n{clean_body}"
    return f"---\n{yaml_str}\n---\n{clean_body}"


def strip_markdown(text: str) -> str:
    """Strip frontmatter and Markdown formatting syntax for pure prose counting."""
    _, body, _ = parse_frontmatter(text)
    cleaned = _CODE_BLOCK_RE.sub(" ", body)
    cleaned = _INLINE_CODE_RE.sub(" ", cleaned)
    cleaned = _IMAGE_RE.sub(" ", cleaned)
    cleaned = _LINK_RE.sub(r"\1", cleaned)
    cleaned = _HTML_TAG_RE.sub(" ", cleaned)
    cleaned = _MD_SYMBOLS_RE.sub(r"\1", cleaned)
    cleaned = _EMPHASIS_RE.sub("", cleaned)
    return cleaned


def count_prose_words(text: str) -> int:
    """Count Chinese characters (excluding punctuation) + English/numeric words.

    Excludes YAML frontmatter and Markdown syntax.
    """
    prose = strip_markdown(text)
    cjk_count = len(_CJK_ONLY_RE.findall(prose))
    # Remove CJK chars before counting Latin/number tokens
    non_cjk = _CJK_CHAR_RE.sub(" ", prose)
    latin_count = len(_LATIN_WORD_RE.findall(non_cjk))
    return cjk_count + latin_count


def slugify_id(text: str, prefix: str = "item") -> str:
    """Generate a filesystem-safe identifier while preserving CJK characters."""
    cleaned = re.sub(r"[\\/:*?\"<>|\s]+", "_", text.strip())
    cleaned = re.sub(r"_+", "_", cleaned).strip("_.")
    return cleaned or prefix
