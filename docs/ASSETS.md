# Third-party assets and licences

| Asset | Source | Licence | Location / use |
|---|---|---|---|
| Space Mono | `@fontsource/space-mono` (npm) | SIL Open Font License 1.1 | Self-hosted via `next/font/local`; alarm codes, page references, labels |
| Lucide icons | `lucide-react` (npm) | ISC | UI icons |
| Application screenshots | Captured from this application by `apps/web/e2e/screenshots.spec.ts` | Project (Apache-2.0) | `apps/web/public/images/screens/` (landing page) |

## Outstanding TODO (A13)

- **Hero photograph**: a licensed photograph of a CNC machine cutting metal (Unsplash or Pexels licence, or a
  supplied image) was not downloaded in the build environment. The landing hero and login panel show a neutral
  dark placeholder with the required overlay. To add one: export AVIF (or WebP) files as
  `apps/web/public/images/hero/hero-desktop.avif` (about 2560x1440) and `hero-mobile.avif` (about 1080x1920
  portrait crop), then record the photographer, source URL and licence in this table. No code change is
  needed; `hero.tsx` detects the files.
- **Aspekta font**: not bundled (no npm package available; binary download not performed). Add the OFL font
  files under `apps/web/public/fonts/aspekta/`, include its `OFL.txt`, and add an `@font-face` rule for
  family "Aspekta" in `src/styles/globals.css`. The CSS token already lists Aspekta first.

No AI-generated images are used anywhere.

## Demo video

`apps/web/public/videos/cnc-clarity-demo.mp4` (60 s, 1280x720, H.264, no audio) and its poster frame are
screen recordings of this application, made by the project, showing synthetic demo data only. To regenerate
against a running stack (API, web, Ollama, seeded data):

    cd apps/web
    node scripts/record-demo.mjs <raw-dir>          # needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD
    python scripts/edit-demo.py <raw-dir> <ffmpeg>  # shortens the LLM wait, fits to 60 s

The editing step shortens the wait for the local model to 1.5 s and speeds the rest up evenly (about 1.3x).
