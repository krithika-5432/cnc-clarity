import { expect, test } from "@playwright/test";

const WIDTHS = [375, 768, 1024, 1440, 1920, 2560];

for (const width of WIDTHS) {
  test(`landing page at ${width}px has no horizontal overflow and a full-height hero`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 768 ? 812 : Math.round(width * 0.5625) });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Every CNC Machine Has a Story. CNC Clarity Helps You Understand It.",
    );
    const m = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      inner: window.innerWidth,
      hero: document.querySelector("main section")?.getBoundingClientRect().height ?? 0,
      vh: window.innerHeight,
    }));
    expect(m.scroll).toBeLessThanOrEqual(m.inner);
    expect(m.hero).toBeGreaterThanOrEqual(m.vh - 1);
    await page.screenshot({ path: `test-results/landing-${width}.png` });
  });
}

test("Watch Demo opens the walkthrough video and X closes it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Open Console" })).toHaveCount(0);
  await expect(page.getByText("Apache-2.0")).toHaveCount(0);
  await page.getByRole("button", { name: "Watch Demo" }).first().click();
  const dialog = page.getByRole("dialog", { name: "CNC Clarity walkthrough" });
  await expect(dialog).toBeVisible();
  const video = dialog.locator("video");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => Math.round(v.duration))).toBe(60);
  await dialog.getByRole("button", { name: "Close video" }).click();
  await expect(dialog).toHaveCount(0);
});

test("hero renders the 3D machining centre model", async ({ page }) => {
  await page.goto("/");
  const visual = page.getByTestId("hero-visual");
  await expect(visual).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  await expect(visual.locator("canvas")).toBeVisible();
  const glb = await page.request.get("/models/cnc-machining-centre.glb");
  expect(glb.ok()).toBeTruthy();
  expect((await glb.body()).subarray(0, 4).toString()).toBe("glTF");
});

test("hero falls back to the rendered poster without WebGL", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error test override
    HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
      return type.startsWith("webgl") ? null : original.call(this, type as "2d", ...(rest as []));
    };
  });
  await page.goto("/");
  const visual = page.getByTestId("hero-visual");
  await expect(visual).toHaveAttribute("data-state", "fallback");
  await expect(visual.locator("canvas")).toHaveCount(0);
  const img = visual.locator("img");
  await expect(img).toBeVisible();
  expect(await img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBeTruthy();
});

test("hero respects reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const visual = page.getByTestId("hero-visual");
  await expect(visual).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  await expect(visual).toHaveAttribute("data-motion", "static");
});

test("hero has bottom-left text, the machine on the right, and animates without scrolling", async ({ page }) => {
  await page.goto("/");
  const hero = page.getByTestId("hero-showcase");
  await expect(page.getByTestId("hero-visual")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  const box = await hero.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const h = document.querySelector("#hero-title")!.getBoundingClientRect();
    const align = getComputedStyle(document.querySelector("#hero-title")!).textAlign;
    return { height: r.height, vh: window.innerHeight, left: h.left / window.innerWidth, bottom: (window.innerHeight - document.querySelector("#hero-title")!.parentElement!.getBoundingClientRect().bottom) / window.innerHeight, width: h.width, align };
  });
  expect(Math.abs(box.height - box.vh)).toBeLessThanOrEqual(1); // exactly one screen, no pinned scroll section
  // Bottom-left, left-aligned text block: about 7% from the left, 12% from the bottom, at most about 600px wide.
  expect(box.align).toMatch(/left|start/);
  expect(box.left).toBeGreaterThan(0.06);
  expect(box.left).toBeLessThan(0.08);
  expect(box.bottom).toBeGreaterThan(0.1);
  expect(box.bottom).toBeLessThan(0.14);
  expect(box.width).toBeLessThanOrEqual(620);
  // The 3D machine is on the right and does not sit behind the text (beyond the soft edge of its fade).
  const layout = await page.evaluate(() => {
    const v = document.querySelector("[data-testid=hero-visual]")!.getBoundingClientRect();
    const t = document.querySelector("#hero-title")!.parentElement!.getBoundingClientRect();
    return { visualLeft: v.left, visualWidth: v.width, textRight: t.right, vw: window.innerWidth };
  });
  expect(layout.visualLeft).toBeGreaterThan(layout.vw * 0.4);
  expect(layout.textRight).toBeLessThanOrEqual(layout.visualLeft + layout.visualWidth * 0.18);
  await expect(hero.getByRole("link", { name: "Get Started" })).toBeVisible();
  await expect(hero.getByRole("button", { name: "Watch Demo" })).toBeVisible();
  await expect(hero.getByText("Explore Features")).toHaveCount(0);
  await expect(page.locator('[data-testid^="caption-"]')).toHaveCount(0);
  await expect(page.getByText("CNC FAULT INTELLIGENCE")).toHaveCount(0);
  // The camera moves on its own: two frames a few seconds apart differ while the page stays at the top.
  const canvas = page.getByTestId("hero-visual").locator("canvas");
  const a = await canvas.screenshot();
  await page.waitForTimeout(4000);
  const b = await canvas.screenshot();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(a.equals(b)).toBe(false);
  // The manufacturer strip follows the hero with clear space.
  const gap = await page.evaluate(() => {
    const strip = document.querySelector('[aria-label="Supported controller manufacturers"]')!.getBoundingClientRect();
    return strip.top - document.querySelector("[data-testid=hero-showcase]")!.getBoundingClientRect().bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(40);
});
