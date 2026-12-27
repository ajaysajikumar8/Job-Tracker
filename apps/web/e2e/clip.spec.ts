import { randomUUID } from "node:crypto";
import { EXTENSION_ID } from "@jat/shared/extension";
import { expect, test } from "@playwright/test";

// Runs against a fresh local install, so it can only run once per server start.
test("a clip reaches the tracker through the Backlog, once", async ({ page, request }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByRole("checkbox", { name: /I have saved the recovery key/ }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  // A local install has no landing page.
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard$/);

  // The product page is still there to read, from the sidebar.
  await page.getByRole("link", { name: "About" }).click();
  await expect(page.getByRole("link", { name: "Open your dashboard" }).first()).toBeVisible();

  await page.goto("/settings/clipper");
  await page.getByRole("button", { name: "Create pairing code" }).click();
  const code = await page.locator("main code").textContent();

  const clip = {
    clip_id: randomUUID(),
    source_url: "https://careers.copperleaf.example/jobs/backend-developer",
    candidate: {
      sector_type: "PRIVATE",
      organization: "Copperleaf Software",
      title: "Backend Developer",
    },
  };
  const send = async () => {
    const response = await request.post("/api/clips", {
      headers: { origin: `chrome-extension://${EXTENSION_ID}`, authorization: `Bearer ${code}` },
      data: clip,
    });
    expect(response.status()).toBe(200);
    return response.json();
  };
  expect(await send()).toMatchObject({ status: "created" });

  // Looked for inside <main>: while a screen streams in, a hidden copy can sit outside it.
  const main = page.getByRole("main");
  await page.goto("/backlog");
  await page.getByRole("checkbox", { name: "Select Backend Developer" }).check();
  await page.getByRole("button", { name: "Accept 1" }).click();
  await expect(main.getByText("The Backlog is empty")).toBeVisible();

  await page.goto("/private");
  await expect(main.locator("tbody tr")).toHaveCount(1);
  await expect(main.locator("tbody")).toContainText("Copperleaf Software");

  expect(await send()).toMatchObject({ status: "unchanged", target: "posting" });
  await page.goto("/backlog");
  await expect(main.getByText("The Backlog is empty")).toBeVisible();
});
