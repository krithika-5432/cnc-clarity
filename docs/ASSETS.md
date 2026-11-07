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
