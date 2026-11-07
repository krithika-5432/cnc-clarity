import { expect, test } from "@playwright/test";

const WIDTHS = [375, 768, 1024, 1440, 1920, 2560];

for (const width of WIDTHS) {
  test(`landing page at ${width}px has no horizontal overflow and a full-height hero`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 768 ? 812 : Math.round(width * 0.5625) });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Every CNC machine has a story. CNC Clarity helps you understand it.",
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
