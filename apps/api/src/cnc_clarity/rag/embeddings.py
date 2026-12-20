"""Local Sentence Transformers embeddings (no external API).

bge-small-en-v1.5: queries get the model's recommended instruction prefix, passages do not.
Vectors are L2-normalised and compared by cosine distance (docs/adr/0005-embeddings.md).
"""

from __future__ import annotations

import logging
import os
import threading
from pathlib import Path
from typing import Any

from cnc_clarity.config import REPO_ROOT, get_settings

log = logging.getLogger("cnc_clarity.embeddings")

_model: Any = None
_model_name: str | None = None
_load_error: str | None = None
_lock = threading.Lock()


class EmbeddingUnavailable(Exception):
    pass


def index_config() -> dict[str, Any]:
    s = get_settings()
    return {
        "model": s.embedding_model,
        "dimension": dimension_hint(),
        "normalized": True,
        "distance": "cosine",
        "query_instruction": s.embedding_query_instruction,
        "passage_instruction": "",
    }


def dimension_hint() -> int:
    if _model is not None:
        return int((getattr(_model, "get_embedding_dimension", None) or _model.get_sentence_embedding_dimension)())
    from cnc_clarity.models import EMBEDDING_DIMENSION

    return EMBEDDING_DIMENSION


def _local_model_dir(name: str) -> Path:
    """Download the model once into a plain directory (no symlinks) and reuse it.

    The Hugging Face cache relies on symlinks, which are unavailable on many Windows setups; a
    local_dir snapshot works everywhere and is persisted as a Docker volume.
    """
    s = get_settings()
    if Path(name).is_dir():
        return Path(name)
    base = Path(s.hf_home) if s.hf_home else REPO_ROOT / "var" / "models"
    target = base / name.replace("/", "__")
    if not (target / "modules.json").exists() and not (target / "config.json").exists():
        from huggingface_hub import snapshot_download

        target.mkdir(parents=True, exist_ok=True)
        snapshot_download(repo_id=name, local_dir=str(target), revision=s.embedding_model_revision,
                          allow_patterns=["*.json", "*.txt", "*.safetensors", "1_Pooling/*", "*.model"])
    return target


def get_model() -> Any:
    global _model, _model_name, _load_error
    s = get_settings()
    with _lock:
        if _model is not None and _model_name == s.embedding_model:
            return _model
        if s.hf_home:
            os.environ.setdefault("HF_HOME", s.hf_home)
        try:
            from sentence_transformers import SentenceTransformer

            _model = SentenceTransformer(str(_local_model_dir(s.embedding_model)), device=s.embedding_device)
            _model_name = s.embedding_model
            _load_error = None
            return _model
        except Exception as exc:  # download failure, missing files, etc.
            _load_error = f"{type(exc).__name__}: {str(exc)[:200]}"
            log.error("embedding model failed to load: %s", _load_error)
            raise EmbeddingUnavailable(f"Embedding model {s.embedding_model} is unavailable.") from exc


def status() -> dict[str, Any]:
    s = get_settings()
    return {
        "model": s.embedding_model,
        "loaded": _model is not None and _model_name == s.embedding_model,
        "error": _load_error,
        "dimension": dimension_hint(),
    }


def embed_passages(texts: list[str], batch_size: int = 32) -> list[list[float]]:
    model = get_model()
    vecs = model.encode(texts, batch_size=batch_size, normalize_embeddings=True, show_progress_bar=False)
    return [v.tolist() for v in vecs]


def embed_query(text: str) -> list[float]:
    model = get_model()
    prefix = get_settings().embedding_query_instruction
    vec = model.encode([prefix + text], normalize_embeddings=True, show_progress_bar=False)[0]
    out: list[float] = vec.tolist()
    return out


def set_test_model(model: Any, name: str) -> None:
    """Tests inject a small deterministic model."""
    global _model, _model_name
    _model, _model_name = model, name
