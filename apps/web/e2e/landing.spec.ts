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
