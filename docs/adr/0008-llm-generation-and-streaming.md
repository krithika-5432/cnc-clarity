# ADR 0008: Grounded generation, citation validation and stage-only streaming

Status: Accepted (2026-11-07)

## Decision

- Provider interface `llm/base.py`; the only implementation is Ollama (`LLM_PROVIDER=ollama`,
  `LLM_BASE_URL`, `LLM_MODEL`). Default model `qwen2.5:7b-instruct`; `llama3.2:3b` below ~8 GB free memory.
  Temperature is clamped to <= 0.1; Ollama structured output (`format` = JSON schema) is used.
- Retrieved passages are labelled `E1..En` inside `<evidence>` tags and declared untrusted data in the system
  prompt (prompt-injection framing). The model may only cite those labels.
- Output is validated with Pydantic. Any citation that is not a provided label discards the entire answer
  (`validation_failed`); an answer without citations is discarded too. A "severity stated in manual" is kept
  only if it appears on or right after a severity/reaction line of a cited passage.
- Document names and page numbers are built from stored chunk metadata, never from model text.
- Streaming (A7): the assistant SSE stream emits only stage events (`routing`, `retrieving`,
  `evidence_found`, `generating`, `validating`, `querying_history`) and then the single validated final
  answer. Tokens are not streamed, so unvalidated text is never displayed.
- The SSE generator opens its own database session because the request-scoped session can be closed before a
  streaming response finishes.
- Prompt versions are stored with each diagnosis and saved incident (`grounded-v3` at the time of writing).

## Known limitation

With `llama3.2:3b` on CPU, answers are grounded and correctly cited but sometimes phrase control reactions
as causes or add unsupported adjectives. Prompt v2/v3 reduced this; the larger default model is
recommended where memory allows.
