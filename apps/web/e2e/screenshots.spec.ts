import { test } from "@playwright/test";

import { signIn } from "./helpers";

// Captures real application screenshots for the landing page "Inside the console" section.
// Run explicitly: CAPTURE_SCREENSHOTS=1 pnpm --filter @cnc-clarity/web e2e screenshots
test("capture application screenshots", async ({ page }) => {
  test.skip(!process.env.CAPTURE_SCREENSHOTS, "set CAPTURE_SCREENSHOTS=1 to refresh landing screenshots");
  const dir = "public/images/screens";
  await signIn(page);
  await page.goto("/insights");
  await page.getByText("Fault severity distribution").waitFor();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${dir}/insights.png` });
  await page.goto("/diagnose?brand=Siemens&code=4225");
  await page.getByText("Source: fault history database").waitFor({ timeout: 200_000 });
  await page.screenshot({ path: `${dir}/diagnose.png` });
  await page.goto("/assistant");
  await page.getByRole("button", { name: "New Chat" }).first().click();
  await page.getByLabel("Controller manufacturer").selectOption("Siemens");
  await page.getByRole("textbox", { name: "Message" }).fill("What does alarm 4225 mean and how was it resolved previously?");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByText("Fault history (PostgreSQL)").waitFor({ timeout: 200_000 });
  await page.screenshot({ path: `${dir}/assistant.png` });
});
