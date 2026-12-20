"""LLM provider interface so the RAG service does not depend on a specific runtime."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any


class LLMUnavailable(Exception):
    """The local LLM could not be reached, timed out, or the model is not installed."""


class LLMBadOutput(Exception):
    """The model answered but the output was not valid JSON for the requested schema."""


class LLMProvider(ABC):
    name: str
    model: str

    @abstractmethod
    def generate_json(self, system: str, user: str, schema: dict[str, Any]) -> dict[str, Any]:
        """Return a parsed JSON object conforming (structurally) to schema."""

    @abstractmethod
    def health(self) -> dict[str, Any]:
        """Return {"reachable": bool, "model_available": bool, "detail": str}."""
