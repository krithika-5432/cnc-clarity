import { expect, test } from "@playwright/test";

import { signIn } from "./helpers";

test("diagnose -> save -> history -> insights -> assistant", async ({ page }) => {
  await signIn(page);
  const totalBefore = (await (await page.request.get("/api/v1/insights/summary")).json()).total_incidents as number;

  // 2-5: open Diagnose, select a machine and controller, enter an alarm code, run the diagnosis.
  await page.getByRole("link", { name: "Diagnose" }).first().click();
  await expect(page.getByRole("heading", { name: "Diagnose", exact: true })).toBeVisible();
  await page.getByLabel("Registered machine (optional)").selectOption({ label: "FAN-VMC-03 - VB-80 Vertical Mill 3" });
  await expect(page.getByLabel("Controller manufacturer")).toHaveValue("FANUC");
  await page.getByLabel("Alarm code").fill("1001");
  await page.getByRole("button", { name: "Analyze Fault" }).click();

  // 6: manual evidence with a page citation built from stored chunk metadata.
  await expect(page.getByRole("heading", { name: "Manual diagnosis" })).toBeVisible({ timeout: 200_000 });
  const citation = page.getByRole("button", { name: /FANUC manual · Page \d+/ }).first();
  if (await citation.count()) {
    await citation.click();
    await expect(page.getByText("Exact retrieved text")).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    // Ollama unavailable or answer discarded: the UI must say so instead of inventing a diagnosis.
    await expect(page.getByText(/Local LLM is unavailable|Generated answer discarded/)).toBeVisible();
  }
  // 7: historical findings are labelled as database evidence.
  await expect(page.getByText("Source: fault history database")).toBeVisible();

  // 8: save the outcome.
  await page.getByRole("button", { name: "Save outcome" }).click();
  await page.getByLabel("Resolution details").fill("E2E: refilled way lube reservoir");
  await page.getByLabel("Downtime in minutes (if known)").fill("25");
  await page.getByRole("button", { name: "Save to history" }).click();
  const saved = page.locator("p", { hasText: /Saved as incident #\d+/ });
  await expect(saved).toBeVisible();
  const incidentNo = (await saved.textContent())!.match(/#(\d+)/)![1];

  // 9-10: History shows the saved incident with its details.
  await page.getByRole("link", { name: "History" }).first().click();
  await expect(page.getByRole("cell", { name: `#${incidentNo}` })).toBeVisible();
  await page.getByRole("cell", { name: `#${incidentNo}` }).click();
  await expect(page.getByText("E2E: refilled way lube reservoir")).toBeVisible();
  await page.keyboard.press("Escape");

  // 11-12: Plant Insights aggregates changed.
  await page.getByRole("link", { name: "Plant Insights" }).first().click();
  await expect(page.getByText((totalBefore + 1).toLocaleString("en-GB"), { exact: true })).toBeVisible();

  // 13-15: an Assistant history question is answered from the database, labelled as such.
  await page.getByRole("link", { name: "Assistant" }).first().click();
  await page.getByRole("button", { name: "New Chat" }).first().click();
  await page.getByLabel("Controller manufacturer").selectOption("FANUC");
  await page.getByRole("textbox", { name: "Message" }).fill("How many times has alarm 1001 occurred before?");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Route: history")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText("Fault history (PostgreSQL)")).toBeVisible();
});
