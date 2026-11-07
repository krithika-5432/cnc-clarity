# ADR 0010: Frontend assets and dependency choices

Status: Accepted (2026-11-07)

## Decision

- Aspekta: no npm distribution was available and binary font downloads were not performed in the development
  environment, so the font stack falls back to `ui-sans-serif, system-ui, "Segoe UI", Roboto`. `--font-sans`
  lists "Aspekta" first; adding the OFL font files under `public/fonts/aspekta/` with an `@font-face` rule
  enables it (TODO in `docs/ASSETS.md`).
- Space Mono is self-hosted from `@fontsource/space-mono` (OFL) via `next/font/local`; no runtime requests
  to Google Fonts.
- Hero photograph: not downloaded (A13). A neutral dark grid placeholder with the required left-to-right
  overlay is shown; `hero.tsx` picks up `public/images/hero/hero-desktop.avif` and `hero-mobile.avif`
  automatically once a licensed image is added.
- Landing "Inside the console" screenshots are captured from the running application by
  `e2e/screenshots.spec.ts`, not mocked.
- shadcn/ui is not installed as a generator; the few primitives needed (button, inputs, drawer, modal, tabs,
  tooltip, table) are written in `components/ui` on top of Radix primitives in the same style.
- Framer Motion was not added: all motion is 150-250 ms CSS transitions that respect
  `prefers-reduced-motion`, so the dependency would be unused.
- The manual viewer renders pages server-side with PyMuPDF (authenticated PNG endpoint) instead of shipping
  pdf.js, and offers the original PDF through the authenticated `/manuals/{id}/file` endpoint.
