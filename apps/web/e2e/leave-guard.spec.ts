import { expect, test } from "@playwright/test";

// Runs against the install that clip.spec.ts has already set up.
test("the job form asks before unsaved typing is lost", async ({ page }) => {
  const main = page.getByRole("main");
  const ask = page.getByRole("dialog", { name: "Leave without saving?" });
  const title = main.getByLabel("Job title");
  const toDashboard = page.getByRole("navigation").getByRole("link", { name: "Dashboard" });

  // Nothing typed, nothing asked.
  await page.goto("/jobs/new?sector=GOVERNMENT");
  await expect(title).toBeVisible();
  await toDashboard.click();
  await expect(page).toHaveURL("/dashboard");

  await page.goto("/jobs/new?sector=GOVERNMENT");
  await title.fill("Clerk");
  await toDashboard.click();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(title).toHaveValue("Clerk");
  await expect(toDashboard).toBeFocused();

  // A reload gets the browser's own warning.
  const warning = page.waitForEvent("dialog");
  await page.evaluate(() => setTimeout(() => location.reload()));
  const dialog = await warning;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();

  await main.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");

  // A box emptied again is not a change.
  await title.fill("");
  await toDashboard.click();
  await expect(page).toHaveURL("/dashboard");

  // Seats are held outside the form library, so they are checked on their own.
  await page.goto("/jobs/new?sector=GOVERNMENT");
  await main.getByLabel("OBC", { exact: true }).first().fill("5");
  await toDashboard.click();
  await ask.getByRole("button", { name: "Leave" }).click();
  await expect(page).toHaveURL("/dashboard");

  // A saved job opened for editing and left alone asks nothing; neither does saving it.
  await page.goto("/jobs/new?sector=GOVERNMENT");
  await main.getByRole("combobox", { name: "Organisation" }).click();
  await page.getByRole("combobox", { name: "Search or type a name" }).fill("Harbour Board");
  await page.getByRole("option", { name: "Add “Harbour Board”" }).click();
  await title.fill("Surveyor");
  await main.getByLabel("Last date to apply").fill("2030-01-31");
  // With an age limit: the form turns saved rules back into boxes, which must not read as a change.
  await main.getByLabel("The notification states an age limit").check();
  await main.getByLabel("Years").first().fill("30");
  await main.getByRole("button", { name: "Add job" }).click();
  await expect(main.getByRole("heading", { level: 1, name: "Surveyor" })).toBeVisible();
  await expect(ask).toHaveCount(0);

  await page.goto(`${page.url()}/edit`);
  await expect(title).toHaveValue("Surveyor");
  await expect(main.getByLabel("The notification states an age limit")).toBeChecked();
  await toDashboard.click();
  await expect(page).toHaveURL("/dashboard");
});
