# ADR 0004: Hybrid retrieval, relevance gate and controller isolation

Status: Accepted (2026-11-07)

## Decision

Retrieval (`apps/api/src/cnc_clarity/rag/retrieval.py`) runs three independent PostgreSQL queries and fuses
them with Reciprocal Rank Fusion (k = 60):

1. Exact alarm code: normalised code (`[^A-Z0-9]` removed) `= ANY(alarm_codes_norm)`; primary-code matches
   rank first.
2. Full-text: `to_tsquery('english', 'tok1 | tok2 | ...')` over the weighted `tsv` column, ranked by
   `ts_rank_cd`.
3. Vector: cosine distance (`<=>`) between the bge query embedding and stored passage embeddings.

Every sub-query has `WHERE c.controller_brand = :brand AND m.index_status = 'indexed'` and, when a series is
chosen, `:series = ANY(m.series_norm)`, applied before `ORDER BY`. A final defence-in-depth filter drops any
chunk whose brand differs. A shared alarm number (for example `1001`, present in the FANUC table and as a
number in the Siemens text) therefore never crosses manufacturers; this is tested in pytest and E2E.

Vector search is an exact scan over the filtered rows instead of an HNSW index: with roughly 5,300 chunks in
total it is fast, and it avoids approximate-index post-filtering that could return fewer rows for a brand.
Revisit (HNSW with `hnsw.iterative_scan`) above ~100k chunks.

Relevance gate (before any LLM call):

- If an alarm code is supplied in the Diagnose form, or appears in an assistant question next to an alarm
  word, at least one exact code match is required. Otherwise the response is exactly
  "Insufficient information available for this fault." and the LLM is not called.
- Questions without a code need cosine similarity >= 0.62 on a top-5 chunk and at least one full-text hit.
  The threshold was set from observed similarities on the real manuals (relevant procedure questions
  0.79-0.86; an unrelated question 0.49).
- When exact matches exist, only those chunks are sent to the LLM (others remain visible as evidence).
  This stopped the 3B model from borrowing messages of neighbouring table rows.

No cross-encoder reranker is used: Hit@5 on the evaluation set is already 1.0 and a reranker would add a
second model download and latency on CPU.
