import { expect, type Page, test } from "@playwright/test";

// Runs against the install that clip.spec.ts has already set up. The tests share one syllabus, so
// they run one after the other.
test.describe.configure({ mode: "serial" });

/** Opens a row's actions menu and picks one item. */
async function choose(page: Page, row: string, item: string) {
  await page
    .getByRole("main")
    .getByRole("button", { name: `Actions for ${row}`, exact: true })
    .click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("a syllabus can be built, reordered, moved and deleted", async ({ page }) => {
  await page.goto("/learn");

  // Looked for inside <main>: while a screen streams in, a hidden copy can sit outside it.
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  const names = () => main.locator("li > div p.font-semibold").allInnerTexts();

  await expect(main.getByText("No syllabus yet")).toBeVisible();
  await main.getByRole("button", { name: "Add a subject" }).click();
  await dialog.getByLabel("Name").fill("Maths");
  await dialog.getByLabel("Notes").fill("Start with the book");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();

  // A subject opens on its own page.
  await main.getByRole("link", { name: "Maths" }).click();
  await expect(page.getByRole("heading", { name: "Maths" })).toBeVisible();
  await expect(main.getByText("Start with the book")).toBeVisible();

  for (const topic of ["Calculus", "Algebra"]) {
    await main.getByRole("button", { name: "Add a topic" }).click();
    await dialog.getByLabel("Name").fill(topic);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(main.getByRole("button", { name: `Actions for ${topic}` })).toBeVisible();
  }
  expect(await names()).toEqual(["Calculus", "Algebra"]);

  await choose(page, "Algebra", "Move up");
  await expect.poll(names).toEqual(["Algebra", "Calculus"]);

  // Rename Calculus and move it under Algebra.
  await choose(page, "Calculus", "Edit");
  await dialog.getByLabel("Name").fill("Calculus I");
  await dialog.getByRole("combobox", { name: "Move under" }).click();
  await page.getByRole("option", { name: "Maths › Algebra" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(main.getByRole("button", { name: "Actions for Calculus I" })).toBeVisible();
  await expect.poll(names).toEqual(["Algebra", "Calculus I"]);

  // A topic cannot be moved into its own subtree: Maths is not offered under Calculus I.
  await choose(page, "Maths", "Edit");
  await dialog.getByRole("combobox", { name: "Move under" }).click();
  await expect(page.getByRole("option", { name: "Maths › Algebra" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  await choose(page, "Maths", "Delete");
  await expect(dialog).toContainText("2 topics under it");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/learn$/);
  await expect(main.getByText("No syllabus yet")).toBeVisible();
});

test("a template can be used twice, and each copy edited and deleted on its own", async ({
  page,
}) => {
  await page.goto("/learn");
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  const aptitude = "General Aptitude (GATE 2027)";

  await expect(main.getByText("No syllabus yet")).toBeVisible();
  await main.getByRole("button", { name: "Start from a template" }).click();
  await expect(dialog.getByRole("link", { name: "Official syllabus" })).toHaveCount(2);
  await expect(dialog.getByText("GATE CS core (2027)")).toBeVisible();
  // A template can be read before it is used.
  await dialog.getByRole("button", { name: `View ${aptitude}` }).click();
  await expect(dialog.getByRole("listitem").nth(2)).toBeVisible();
  await dialog.getByRole("button", { name: `Hide ${aptitude}` }).click();
  await dialog.getByRole("button", { name: `Use ${aptitude}` }).click();
  await expect(
    main.getByRole("button", { name: `Actions for ${aptitude}`, exact: true }),
  ).toBeVisible();
  await expect(main.getByText("0 / 13 done · 0%")).toBeVisible();

  // The same template again is a second, labelled copy.
  await main.getByRole("button", { name: "Add a subject" }).click();
  await page.getByRole("menuitem", { name: "From a template…" }).click();
  await dialog.getByRole("button", { name: `Use ${aptitude}` }).click();
  await expect(
    main.getByRole("button", { name: `Actions for ${aptitude} (copy 2)`, exact: true }),
  ).toBeVisible();

  // Changing one copy leaves the other alone.
  await choose(page, aptitude, "Edit");
  await dialog.getByLabel("Name").fill("My aptitude");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(
    main.getByRole("button", { name: "Actions for My aptitude", exact: true }),
  ).toBeVisible();
  await expect(
    main.getByRole("button", { name: `Actions for ${aptitude} (copy 2)`, exact: true }),
  ).toBeVisible();

  // Leave nothing behind for the tests that follow.
  for (const name of ["My aptitude", `${aptitude} (copy 2)`]) {
    await choose(page, name, "Delete");
    await expect(dialog).toContainText("17 topics under it");
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  await expect(main.getByText("No syllabus yet")).toBeVisible();
});

test("topics can be ticked and revised, and the latest revision undone", async ({ page }) => {
  await page.goto("/learn");
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");

  await expect(main.getByText("No syllabus yet")).toBeVisible();
  await main.getByRole("button", { name: "Add a subject" }).click();
  await dialog.getByLabel("Name").fill("Physics");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await main.getByRole("link", { name: "Physics" }).click();
  for (const topic of ["Optics", "Mechanics"]) {
    await main.getByRole("button", { name: "Add a topic" }).click();
    await dialog.getByLabel("Name").fill(topic);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(main.getByRole("checkbox", { name: `Mark ${topic} done` })).toBeVisible();
  }
  await expect(main.getByText("0 / 2 done · 0%")).toBeVisible();

  // Ticking a topic updates the subject's figures and starts the schedule.
  // The box follows the server, so it flips after the save rather than on the click.
  await main.getByRole("checkbox", { name: "Mark Optics done" }).click();
  await expect(main.getByText("1 / 2 done · 50%")).toBeVisible();
  await expect(main.getByText(/^revised 0× · due /)).toBeVisible();

  // "Revise all" revises the ticked topic and skips the other.
  await main.getByRole("button", { name: "Revise all" }).click();
  await expect(page.getByText("Revised 1 topic").first()).toBeVisible();
  await expect(main.getByText(/^revised 1× · due /)).toBeVisible();
  await expect(main.getByText("Last revision: 1 topic.")).toBeVisible();

  await main.getByRole("button", { name: "Undo last revision" }).click();
  await expect(main.getByText(/^revised 0× · due /)).toBeVisible();
  await expect(main.getByText(/Last revision/)).toHaveCount(0);

  // Unticking clears the schedule.
  await main.getByRole("checkbox", { name: "Mark Optics done" }).click();
  await expect(main.getByText("0 / 2 done · 0%")).toBeVisible();
  await expect(main.getByText(/revised \d×/)).toHaveCount(0);

  await choose(page, "Physics", "Delete");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(main.getByText("No syllabus yet")).toBeVisible();
});

test("a government job linked to a syllabus shows how ready you are", async ({ page }) => {
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  await page.goto("/learn");
  await main.getByRole("button", { name: "Add a subject" }).click();
  await dialog.getByLabel("Name").fill("Chemistry");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await main.getByRole("link", { name: "Chemistry" }).click();
  for (const topic of ["Bonds", "Acids"]) {
    await main.getByRole("button", { name: "Add a topic" }).click();
    await dialog.getByLabel("Name").fill(topic);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(main.getByRole("checkbox", { name: `Mark ${topic} done` })).toBeVisible();
  }
  await main.getByRole("checkbox", { name: "Mark Bonds done" }).click();
  await expect(main.getByText("1 / 2 done · 50%")).toBeVisible();

  await page.goto("/jobs/new?sector=GOVERNMENT");
  await main.getByRole("combobox", { name: "Organisation" }).click();
  await page.getByRole("combobox", { name: "Search or type a name" }).fill("Beacon Board");
  await page.getByRole("option", { name: "Add “Beacon Board”" }).click();
  await main.getByLabel("Job title").fill("Chemist");
  await main.getByRole("button", { name: "Add job" }).click();

  const ready = main.getByRole("region", { name: "Preparedness" });
  await expect(ready.getByText("Not set up.")).toBeVisible();
  await ready.getByRole("combobox", { name: "Syllabus" }).click();
  await page.getByRole("option", { name: "Chemistry" }).click();
  await expect(ready.getByText("25% ready")).toBeVisible();
  await expect(ready.getByText("coverage 50% · revision 0%")).toBeVisible();
  await expect(ready.getByRole("listitem").first()).toContainText("Acids");

  await page.goto("/government");
  await expect(main.getByRole("row", { name: /Chemist/ })).toContainText("25%");

  await page.goto("/learn");
  await main.getByRole("link", { name: "Chemistry" }).click();
  await choose(page, "Chemistry", "Delete");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(main.getByText("No syllabus yet")).toBeVisible();
});
