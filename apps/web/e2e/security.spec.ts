import { expect, test } from "@playwright/test";

import { csrf, signIn } from "./helpers";

test("unauthenticated visitors are redirected to login with an internal next path", async ({ page }) => {
  await page.goto("/history");
  await expect(page).toHaveURL(/\/login\?next=%2Fhistory/);
});

test("a lower-role user cannot access administration", async ({ page, request }) => {
  const email = `viewer-${Date.now()}@plant.test`;
  const password = "Viewer-Pass-2026x";
  const r = await request.post("/api/v1/auth/register", { data: { full_name: "E2E Viewer", email, password } });
  expect(r.status()).toBe(201);
  expect((await r.json()).role).toBe("viewer");
  await signIn(page, email, password);
  await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0);
  await page.goto("/admin/users");
  await expect(page.getByText("Error 403")).toBeVisible();
  const api = await page.request.get("/api/v1/admin/users");
  expect(api.status()).toBe(403);
});

test("a FANUC query never retrieves Siemens or Mitsubishi chunks", async ({ page }) => {
  await signIn(page);
  const res = await page.request.post("/api/v1/diagnose/analyze", {
    headers: { "x-csrf-token": await csrf(page) },
    data: { controller_brand: "FANUC", alarm_code: "4225" },
    timeout: 200_000,
  });
  const body = await res.json();
  expect(body.status).toBe("insufficient"); // 4225 exists only in the Siemens manual
  expect(body.message).toBe("Insufficient information available for this fault.");
  expect(body.evidence.every((e: { controller_brand: string }) => e.controller_brand === "FANUC")).toBe(true);
});

test("a failed PDF upload does not create an indexed manual", async ({ page }) => {
  await signIn(page);
  const before = (await (await page.request.get("/api/v1/manuals")).json()).length;
  const res = await page.request.post("/api/v1/manuals/upload", {
    headers: { "x-csrf-token": await csrf(page) },
    multipart: { controller_brand: "FANUC", file: { name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") } },
  });
  expect(res.status()).toBe(422);
  expect((await (await page.request.get("/api/v1/manuals")).json()).length).toBe(before);
});
