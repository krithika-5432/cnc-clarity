# ADR 0005: Embedding model, index configuration and mismatch refusal

Status: Accepted (2026-11-07)

## Decision

- Model: `BAAI/bge-small-en-v1.5` (384 dimensions) via Sentence Transformers, configurable with
  `EMBEDDING_MODEL`, pinned to revision `EMBEDDING_MODEL_REVISION` (default
  `5c38ec7c405ec4b44b94cc5a9bb96e735b38267a`).
- Queries are prefixed with the model's recommended instruction
  ("Represent this sentence for searching relevant passages: "); passages are embedded without a prefix.
  All vectors are L2-normalised and compared with cosine distance (A8).
- Each indexed manual stores `index_config = {model, dimension, normalized, distance, query_instruction,
  passage_instruction}`. Retrieval compares it with the running configuration and refuses with an
  "embedding mismatch" status instead of mixing vector spaces. Ingestion refuses a model whose dimension
  differs from the `vector(384)` column (a migration is required first).
- The model is downloaded once with `huggingface_hub.snapshot_download(local_dir=...)` into
  `var/models/` (or `HF_HOME`, a Docker volume). The default Hugging Face cache relies on symlinks; on the
  Windows development machine the snapshot directory stayed empty, so a plain local directory is used.
