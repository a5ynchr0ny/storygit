"""Optional, pluggable, async LLM provider layer (OpenAI-compatible & native Gemini)."""

from __future__ import annotations

import json
import logging
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import yaml

from backend.config import LLMConfig
from backend.schemas import PromptActionDefinition
from backend.services.context_builder import BuiltContext
from backend.services.git_service import GitService

logger = logging.getLogger("storygit.llm")


class LLMError(RuntimeError):
    """Raised when an LLM request fails or LLM is not configured."""


BUILTIN_CONSISTENCY_ACTION = PromptActionDefinition(
    id="consistency_check",
    name="防吃书校验",
    description="比对当前场景正文与近期改动，对照 world/ 设定卡排查人物、时间线与势力逻辑冲突",
    icon="shield",
    include_world=True,
    include_diff=True,
    builtin=True,
    system_prompt=(
        "你是一位严谨的长篇小说世界观审校编辑，专门负责「防吃书」一致性检查。\n"
        "请仔细核对场景正文、近期改动 Diff 与世界观设定卡（人物性格/习惯/忌讳、势力规则、时间线伏笔）。\n"
        "如果发现矛盾、遗漏或疑似吃书，请按【高风险冲突】【潜在疑点】【核对通过】分类列出并引用原句；"
        "若未发现明显冲突，也请简要确认已核对的设定点。"
    ),
    user_prompt=(
        "【场景标题】{{scene_title}}\n\n"
        "【命中的世界观与人物设定卡】\n{{world_context}}\n\n"
        "【本场近期改动 Diff（如有）】\n{{diff_text}}\n\n"
        "【待校验正文】\n{{target_text}}"
    ),
)


class BaseLLMProvider(ABC):
    """Abstract base interface for StoryGit LLM providers."""

    def __init__(self, config: LLMConfig) -> None:
        self.config = config

    def _build_client(self) -> httpx.AsyncClient:
        proxy = self.config.proxy.strip() or None
        return httpx.AsyncClient(
            proxy=proxy,
            timeout=httpx.Timeout(120.0, connect=20.0),
        )

    @abstractmethod
    async def complete(self, system_prompt: str, user_prompt: str) -> str:
        """Run a single non-streaming completion and return text."""

    @abstractmethod
    async def stream(self, system_prompt: str, user_prompt: str) -> AsyncIterator[str]:
        """Stream text tokens asynchronously."""


class OpenAICompatibleProvider(BaseLLMProvider):
    """Supports OpenAI, DeepSeek, Ollama, OpenRouter, and any OpenAI-compatible relay."""

    def _endpoint(self) -> str:
        base = self.config.base_url.strip().rstrip("/") or "https://api.openai.com/v1"
        if base.endswith("/chat/completions"):
            return base
        return f"{base}/chat/completions"

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.config.api_key.strip():
            headers["Authorization"] = f"Bearer {self.config.api_key.strip()}"
        return headers

    def _payload(self, system_prompt: str, user_prompt: str, stream: bool) -> dict:
        messages = []
        if system_prompt.strip():
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": user_prompt})
        return {
            "model": self.config.model.strip() or "gpt-4o-mini",
            "messages": messages,
            "temperature": self.config.temperature,
            "stream": stream,
        }

    async def complete(self, system_prompt: str, user_prompt: str) -> str:
        async with self._build_client() as client:
            resp = await client.post(
                self._endpoint(),
                headers=self._headers(),
                json=self._payload(system_prompt, user_prompt, stream=False),
            )
            if resp.status_code >= 400:
                raise LLMError(f"LLM 请求失败 ({resp.status_code}): {resp.text[:300]}")
            data = resp.json()
            choices = data.get("choices") or []
            if not choices:
                return ""
            return str(choices[0].get("message", {}).get("content") or "").strip()

    async def stream(self, system_prompt: str, user_prompt: str) -> AsyncIterator[str]:
        async with self._build_client() as client:
            async with client.stream(
                "POST",
                self._endpoint(),
                headers=self._headers(),
                json=self._payload(system_prompt, user_prompt, stream=True),
            ) as resp:
                if resp.status_code >= 400:
                    body = await resp.aread()
                    raise LLMError(
                        f"LLM 流式请求失败 ({resp.status_code}): {body.decode('utf-8', errors='replace')[:300]}"
                    )
                async for line in resp.aiter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if raw == "[DONE]":
                        break
                    try:
                        chunk = json.loads(raw)
                        delta = (chunk.get("choices") or [{}])[0].get("delta", {})
                        token = delta.get("content")
                        if token:
                            yield str(token)
                    except json.JSONDecodeError:
                        continue


class GeminiProvider(BaseLLMProvider):
    """Native Google Gemini REST API provider."""

    def _endpoint(self, stream: bool) -> str:
        base = self.config.base_url.strip().rstrip("/")
        if not base or "openai.com" in base:
            base = "https://generativelanguage.googleapis.com"
        model = self.config.model.strip() or "gemini-2.0-flash"
        if stream:
            return f"{base}/v1beta/models/{model}:streamGenerateContent?alt=sse"
        return f"{base}/v1beta/models/{model}:generateContent"

    def _headers(self) -> dict[str, str]:
        return {
            "Content-Type": "application/json",
            "x-goog-api-key": self.config.api_key.strip(),
        }

    def _payload(self, system_prompt: str, user_prompt: str) -> dict:
        payload: dict = {
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {"temperature": self.config.temperature},
        }
        if system_prompt.strip():
            payload["systemInstruction"] = {"parts": [{"text": system_prompt}]}
        return payload

    @staticmethod
    def _extract_gemini_text(data: dict) -> str:
        candidates = data.get("candidates") or []
        if not candidates:
            return ""
        parts = candidates[0].get("content", {}).get("parts") or []
        return "".join(str(p.get("text") or "") for p in parts)

    async def complete(self, system_prompt: str, user_prompt: str) -> str:
        async with self._build_client() as client:
            resp = await client.post(
                self._endpoint(stream=False),
                headers=self._headers(),
                json=self._payload(system_prompt, user_prompt),
            )
            if resp.status_code >= 400:
                raise LLMError(f"Gemini 请求失败 ({resp.status_code}): {resp.text[:300]}")
            return self._extract_gemini_text(resp.json()).strip()

    async def stream(self, system_prompt: str, user_prompt: str) -> AsyncIterator[str]:
        async with self._build_client() as client:
            async with client.stream(
                "POST",
                self._endpoint(stream=True),
                headers=self._headers(),
                json=self._payload(system_prompt, user_prompt),
            ) as resp:
                if resp.status_code >= 400:
                    body = await resp.aread()
                    raise LLMError(
                        f"Gemini 流式请求失败 ({resp.status_code}): {body.decode('utf-8', errors='replace')[:300]}"
                    )
                async for line in resp.aiter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if not raw or raw == "[DONE]":
                        continue
                    try:
                        chunk = json.loads(raw)
                        text = self._extract_gemini_text(chunk)
                        if text:
                            yield text
                    except json.JSONDecodeError:
                        continue


def create_llm_provider(config: LLMConfig) -> BaseLLMProvider:
    if not config.is_configured:
        raise LLMError("尚未配置 LLM API Key（请先在右上角「设置」中填入模型与密钥）")
    if config.provider == "gemini":
        return GeminiProvider(config)
    return OpenAICompatibleProvider(config)


def load_prompt_actions(repo_path: Path) -> list[PromptActionDefinition]:
    """Load built-in actions plus user-defined YAML actions from .storygit/prompts/*.yaml."""
    actions: list[PromptActionDefinition] = [BUILTIN_CONSISTENCY_ACTION]
    prompts_dir = repo_path / ".storygit" / "prompts"
    if not prompts_dir.is_dir():
        return actions

    for yaml_file in sorted(prompts_dir.glob("*.yaml")):
        try:
            raw = yaml.safe_load(yaml_file.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                continue
            action = PromptActionDefinition(
                id=str(raw.get("id") or yaml_file.stem),
                name=str(raw.get("name") or yaml_file.stem),
                description=str(raw.get("description") or ""),
                icon=str(raw.get("icon") or "sparkles"),
                include_world=bool(raw.get("include_world", True)),
                include_diff=bool(raw.get("include_diff", False)),
                system_prompt=str(raw.get("system_prompt") or ""),
                user_prompt=str(raw.get("user_prompt") or "{{target_text}}"),
                builtin=False,
            )
            actions.append(action)
        except Exception as exc:
            logger.warning("Failed to load prompt file %s: %s", yaml_file, exc)

    return actions


def render_prompt_template(
    template: str,
    ctx: BuiltContext,
    custom_instruction: str = "",
) -> str:
    rendered = (
        template.replace("{{scene_title}}", ctx.scene_title)
        .replace("{{scene_body}}", ctx.scene_body)
        .replace("{{selected_text}}", ctx.selected_text or ctx.scene_body)
        .replace("{{target_text}}", ctx.target_text)
        .replace("{{world_context}}", ctx.render_world_context())
        .replace("{{diff_text}}", ctx.diff_text or "（无近期 Diff 变动）")
    )
    if custom_instruction.strip():
        rendered += f"\n\n【补充要求】\n{custom_instruction.strip()}"
    return rendered


async def summarize_commit_to_note(
    git_service: GitService,
    llm_config: LLMConfig,
    commit_hash: str,
) -> str:
    """Summarize a commit diff in one Chinese sentence and attach via `git notes add`."""
    provider = create_llm_provider(llm_config)
    diff_text = await git_service.get_commit_diff(commit_hash)
    if not diff_text.strip():
        return ""

    truncated_diff = diff_text[:12000]
    system_prompt = (
        "你是小说版本管理助手。请根据给定的 Git Diff，用一句简明自然、不超过 40 字的中文人话概括本次修改内容"
        "（例如：“删去交剑桥段，改为雨夜冷战对峙”）。不要输出引号、编号或多余解释。"
    )
    user_prompt = f"以下是本次提交的变动记录：\n\n{truncated_diff}"

    summary = await provider.complete(system_prompt, user_prompt)
    clean_summary = summary.strip().strip("“”\"'").splitlines()[0] if summary.strip() else ""
    if clean_summary:
        await git_service.add_commit_note(commit_hash, clean_summary)
    return clean_summary
