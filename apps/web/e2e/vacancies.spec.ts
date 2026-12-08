import { expect, test } from "@playwright/test";

// Runs against the install that clip.spec.ts has already set up.
test("seats by category show on the job and the tab, and survive an unrelated edit", async ({
  page,
}) => {
  // Looked for inside <main>: while a screen streams in, a hidden copy can sit outside it.
  const main = page.getByRole("main");
  // The eligibility part of the form names the same categories, so the boxes are looked for here.
  const boxes = main.locator("section", {
    has: page.getByRole("heading", { name: "Vacancies by category" }),
  });
  await page.goto("/jobs/new?sector=GOVERNMENT");

  await main.getByRole("combobox", { name: "Organisation" }).click();
  await page.getByRole("combobox", { name: "Search or type a name" }).fill("Lantern Commission");
  await page.getByRole("option", { name: "Add “Lantern Commission”" }).click();
  await main.getByLabel("Job title").fill("Assistant");
  await main.getByLabel("Vacancies", { exact: true }).fill("500");
  await boxes.getByLabel("General / Unreserved").fill("350");
  await boxes.getByLabel("OBC").fill("130");
  await expect(boxes.getByText("Sum 480 · total 500 · 20 short")).toBeVisible();
  await main.getByRole("button", { name: "Add job" }).click();

  const seats = main.getByRole("region", { name: "Vacancies by category" });
  await expect(seats.getByRole("row", { name: /General \/ Unreserved 350/ })).toBeVisible();
  await expect(seats.getByRole("row", { name: /OBC 130/ })).toBeVisible();
  await expect(
    seats.getByText("The categories add up to 480, but the total is 500."),
  ).toBeVisible();
  const jobUrl = page.url();

  await page.goto("/government");
  await expect(main.locator("tbody")).toContainText("no category in your profile");

  // An edit that leaves the boxes alone keeps them; clearing them removes the breakdown.
  await page.goto(`${jobUrl}/edit`);
  await expect(boxes.getByLabel("OBC")).toHaveValue("130");
  await main.getByLabel("Job title").fill("Senior Assistant");
  await main.getByRole("button", { name: "Save changes" }).click();
  await expect(main.getByRole("heading", { level: 1, name: "Senior Assistant" })).toBeVisible();
  await expect(seats.getByRole("row", { name: /OBC 130/ })).toBeVisible();

  await page.goto(`${jobUrl}/edit`);
  await boxes.getByLabel("General / Unreserved").fill("");
  await boxes.getByLabel("OBC").fill("");
  await main.getByRole("button", { name: "Save changes" }).click();
  await expect(main.getByRole("heading", { level: 1, name: "Senior Assistant" })).toBeVisible();
  await expect(seats).toHaveCount(0);
});
