# Manuals

Manufacturer manuals are not committed (`.gitignore` and a pre-commit hook block `data/manuals/**/*.pdf`).
Place them locally:

```text
data/manuals/fanuc/        any file name, .pdf
data/manuals/siemens/
data/manuals/mitsubishi/
```

The folder defines the manufacturer. Run `make ingest` (Windows: `.\scripts\dev.ps1 ingest`).

## Manuals supplied for this build (ingested 2026-11-07)

| Folder | Document (PDF title) | Pages | Series detected | Chunks | Alarm-structured | Pages needing OCR |
|---|---|---:|---|---:|---:|---:|
| fanuc | VB Series FANUC 0i MF Control Maintenance Manual (machine builder manual) | 114 | 0i-MF | 117 | 18 | 77 |
| siemens | SINUMERIK 828D, SINAMICS S120 Alarms - Diagnostics Manual 10/2015 | 1,232 | 828D | 3,317 | 3,174 | 9 |
| mitsubishi | M700V/M70V/E70 Series Handbook (IB-1500928-F) | 449 | M700V, M70V, E70 | 1,915 | 498 | 11 |

Notes:

- Page numbers in citations and in the viewer are 1-based PDF page indexes, which can differ from the page
  numbers printed in the document (for example, the FANUC alarm table is printed page 30 but PDF page 31).
- FANUC: most of the 114 pages are drawings and parts lists with no extractable text (77 pages). They were
  reported as needing OCR and are not indexed. Alarm coverage is the machine builder's PLC alarm table
  (18 entries in the 1001-2002 range) on PDF page 31 plus procedural text; the manual does not contain FANUC CNC
  system alarms such as SV or OH series, so those are refused.
- Siemens: alarm entries (number, title, Parameters, Explanation, Reaction, Remedy, Program continuation) are
  kept together; long SINAMICS entries are split with the alarm header repeated in every part.
- Mitsubishi: entries anchored on the `Details` line (`M01 0013`, `T01 0116`, `Y02 0051 x005`, `P39`, and
  servo codes under section titles such as "Servo Errors (S01/S03/S04)"). The Parameters and PLC Devices
  chapters are indexed with the fallback splitter. The PDF is permission-encrypted but readable.

## OCR extension point

Pages with fewer than 80 extractable characters are recorded in `manuals.ocr_required_pages` and
`ingestion_jobs.ocr_required_pages`, shown in the UI, and skipped. To add OCR, implement a function that
returns text for a page image (for example with Tesseract via `pytesseract`) and call it from
`rag/extract.py` for pages where `needs_ocr` is true, before chunking. Re-run ingestion with `--force`.
