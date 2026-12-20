import { defineConfig, devices } from "@playwright/test";

// E2E tests run against a running stack (API on :8000, web on :3000 or the Caddy origin).
// Credentials come from the environment (E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD), never from the repo.
export default defineConfig({
  testDir: "./e2e",
  timeout: 240_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
});
