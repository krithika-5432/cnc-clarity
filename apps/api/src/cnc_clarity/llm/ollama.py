"""Ollama provider (local, no API key)."""

from __future__ import annotations

import json
from typing import Any

import httpx

from cnc_clarity.config import get_settings
from cnc_clarity.llm.base import LLMBadOutput, LLMProvider, LLMUnavailable


class OllamaProvider(LLMProvider):
    name = "ollama"

    def __init__(self, base_url: str | None = None, model: str | None = None, timeout: float | None = None) -> None:
        s = get_settings()
        self.base_url = (base_url or s.llm_base_url).rstrip("/")
        self.model = model or s.llm_model
        self.timeout = timeout or s.llm_timeout_seconds
        self.temperature = min(s.llm_temperature, 0.1)

    def generate_json(self, system: str, user: str, schema: dict[str, Any]) -> dict[str, Any]:
        payload = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "stream": False,
            "format": schema,
            "options": {"temperature": self.temperature, "num_ctx": 8192, "seed": 7},
            "keep_alive": "15m",
        }
        try:
            resp = httpx.post(f"{self.base_url}/api/chat", json=payload,
                              timeout=httpx.Timeout(self.timeout, connect=5.0))
        except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
            raise LLMUnavailable("Ollama is not reachable.") from exc
        except httpx.TimeoutException as exc:
            raise LLMUnavailable("Ollama did not respond before the timeout.") from exc
        except httpx.HTTPError as exc:
            raise LLMUnavailable(f"Ollama request failed ({type(exc).__name__}).") from exc
        if resp.status_code == 404:
            raise LLMUnavailable(f"Model {self.model} is not installed in Ollama. Run: ollama pull {self.model}")
        if resp.status_code >= 400:
            raise LLMUnavailable(f"Ollama returned HTTP {resp.status_code}.")
        try:
            content = resp.json()["message"]["content"]
            data = json.loads(content)
        except (KeyError, ValueError, TypeError) as exc:
            raise LLMBadOutput("Model output was not valid JSON.") from exc
        if not isinstance(data, dict):
            raise LLMBadOutput("Model output was not a JSON object.")
        return data

    def health(self) -> dict[str, Any]:
        try:
            resp = httpx.get(f"{self.base_url}/api/tags", timeout=3.0)
            resp.raise_for_status()
            names = {m.get("name") for m in resp.json().get("models", [])} | {
                m.get("model") for m in resp.json().get("models", [])}
        except (httpx.HTTPError, ValueError):
            return {"reachable": False, "model_available": False, "detail": "Ollama is not reachable."}
        available = self.model in names or f"{self.model}:latest" in names
        return {"reachable": True, "model_available": available,
                "detail": "ready" if available else f"Model {self.model} is not installed. Run: ollama pull {self.model}"}


_provider: LLMProvider | None = None


def get_provider() -> LLMProvider:
    global _provider
    if _provider is None:
        s = get_settings()
        if s.llm_provider != "ollama":
            raise LLMUnavailable(f"Unsupported LLM_PROVIDER {s.llm_provider}")
        _provider = OllamaProvider()
    return _provider


def set_provider(provider: LLMProvider | None) -> None:
    """Tests inject fake providers."""
    global _provider
    _provider = provider
