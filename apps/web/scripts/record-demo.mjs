// Records the raw "Watch Demo" footage: a signed-in walk through every console page, driven by Playwright
// against the running stack (API on :8000, web on :3000). Long waits for the local LLM are logged as
// "cut" ranges so scripts/edit-demo.py can shorten them; nothing in the footage is mocked.
//
// Usage (from apps/web, with E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD set):
//   node scripts/record-demo.mjs <output-dir>
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const EMAIL = process.env.E2E_ADMIN_EMAIL;
const PASSWORD = process.env.E2E_ADMIN_PASSWORD;
const OUT = path.resolve(process.argv[2] ?? "demo-raw");
if (!EMAIL || !PASSWORD) throw new Error("Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD");
fs.mkdirSync(OUT, { recursive: true });

const SIZE = { width: 1280, height: 720 };
const browser = await chromium.launch();

// Sign in outside the recording so the video starts inside the console.
const login = await browser.newContext({ viewport: SIZE });
const lp = await login.newPage();
await lp.goto(`${BASE}/login?next=/home`);
await lp.getByLabel("Email").fill(EMAIL);
await lp.getByLabel("Password", { exact: true }).fill(PASSWORD);
await lp.getByRole("button", { name: "Sign In" }).click();
await lp.waitForURL((u) => u.pathname === "/home");
const state = await login.storageState();
await login.close();

const ctx = await browser.newContext({ viewport: SIZE, storageState: state, recordVideo: { dir: OUT, size: SIZE } });
const page = await ctx.newPage();
const t0 = Date.now();
const marks = [];
const now = () => (Date.now() - t0) / 1000;
const pause = (ms) => page.waitForTimeout(ms);
const cut = async (fn) => { const start = now(); await fn(); marks.push({ start, end: now() }); };
const nav = async (href) => {
  await page.locator(`nav[aria-label="Main navigation"] a[href="${href}"]`).first().click();
  await page.waitForURL((u) => u.pathname === href);
  await page.waitForLoadState("networkidle");
};
const scroll = async (dy, steps = 6) => { for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, dy / steps); await pause(120); } };

await page.goto(`${BASE}/home`);
await cut(() => page.waitForLoadState("networkidle"));
await page.mouse.move(700, 400);
await pause(2500);
await scroll(500);
await pause(1500);

await nav("/insights");
await pause(2500);
await scroll(700);
await pause(2000);

await nav("/diagnose");
await pause(1000);
await page.getByLabel("Registered machine (optional)").selectOption({ label: "FAN-VMC-03 - VB-80 Vertical Mill 3" });
await pause(700);
await page.getByLabel("Alarm code").pressSequentially("1001", { delay: 140 });
await pause(600);
await page.getByRole("button", { name: "Analyze Fault" }).click();
await pause(1800);
await cut(() => page.getByRole("heading", { name: "Manual diagnosis" }).waitFor({ timeout: 300_000 }));
await pause(3000);
await scroll(450);
await pause(2000);
const citation = page.getByRole("button", { name: /FANUC manual · Page \d+/ }).first();
if (await citation.count()) {
  await citation.click();
  await pause(3000);
  await page.keyboard.press("Escape");
  await pause(500);
}

await nav("/assistant");
await pause(800);
await page.getByRole("button", { name: "New Chat" }).first().click();
await pause(800);
await page.getByLabel("Controller manufacturer").selectOption("FANUC");
await pause(500);
await page.getByRole("textbox", { name: "Message" }).pressSequentially("How many times has alarm 1001 occurred before?", { delay: 35 });
await page.getByRole("button", { name: "Send message" }).click();
await pause(1500);
await cut(() => page.getByText("Route: history").waitFor({ timeout: 300_000 }));
await pause(3500);

await nav("/forecasting");
await pause(4000);
await scroll(500);
await pause(1500);

await nav("/history");
await pause(2500);
await page.locator("tbody tr").first().click();
await pause(2500);
await page.keyboard.press("Escape");
await pause(400);

await nav("/manuals");
await pause(2500);
await page.locator('main a[href^="/manuals/"]').first().click();
await page.waitForURL((u) => /\/manuals\/.+/.test(u.pathname));
await cut(() => page.waitForLoadState("networkidle"));
await pause(3500);

await nav("/settings");
await pause(2500);
for (const href of ["/admin/users", "/admin/ingestion", "/admin/audit", "/admin/system"]) {
  await nav(href);
  await pause(2300);
}
await nav("/home");
await pause(1500);

const total = now();
const video = page.video();
await ctx.close();
await browser.close();
const raw = await video.path();
fs.writeFileSync(path.join(OUT, "marks.json"), JSON.stringify({ video: raw, total, cuts: marks }, null, 2));
console.log(JSON.stringify({ video: raw, total, cuts: marks }));
