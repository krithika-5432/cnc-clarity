// Renders the hero fallback posters from the real 3D scene (static pose, as shown with reduced motion).
// The posters are shown while the model loads and when WebGL is unavailable.
//
// Usage (web dev server on :3000): node scripts/render-hero-poster.mjs
import { chromium } from "@playwright/test";
import path from "node:path";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const OUT = path.resolve(import.meta.dirname, "..", "public", "images", "hero");
const TARGETS = [
  { file: "cnc-3d-poster.jpg", viewport: { width: 1440, height: 900 }, scale: 1.5 },
  { file: "cnc-3d-poster-mobile.jpg", viewport: { width: 390, height: 844 }, scale: 2 },
];

const browser = await chromium.launch();
for (const t of TARGETS) {
  const page = await browser.newPage({ viewport: t.viewport, deviceScaleFactor: t.scale });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(BASE);
  await page.waitForSelector('[data-testid="hero-visual"][data-state="ready"]', { timeout: 120_000 });
  // Only the 3D render: hide the header, hero text, overlays, mask and the poster itself.
  await page.addStyleTag({
    content: `header, [data-testid="hero-showcase"] > :not(:first-child), [data-testid="hero-visual"] ~ div, [data-testid="hero-visual"] img { visibility: hidden !important; }
              [data-testid="hero-visual"] { mask-image: none !important; }`,
  });
  await page.waitForTimeout(1500);
  await page.locator('[data-testid="hero-visual"]').screenshot({ path: path.join(OUT, t.file), type: "jpeg", quality: 84 });
  console.log(`wrote ${t.file}`);
  await page.close();
}
await browser.close();
