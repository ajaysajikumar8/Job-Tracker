import { expect, test } from "@playwright/test";

// Runs against the install that clip.spec.ts has already set up. The tests share one syllabus, so
// they run one after the other.
test.describe.configure({ mode: "serial" });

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
  await expect(main.getByText("Start with the book")).toBeVisible();

  for (const topic of ["Calculus", "Algebra"]) {
    await main.getByRole("button", { name: "Add a topic under Maths" }).click();
    await dialog.getByLabel("Name").fill(topic);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(main.getByRole("button", { name: `Edit ${topic}` })).toBeVisible();
  }
  expect(await names()).toEqual([expect.stringContaining("Maths"), "Calculus", "Algebra"]);

  await main.getByRole("button", { name: "Move Algebra up" }).click();
  await expect.poll(names).toEqual([expect.stringContaining("Maths"), "Algebra", "Calculus"]);

  // Rename Calculus and move it under Algebra.
  await main.getByRole("button", { name: "Edit Calculus" }).click();
  await dialog.getByLabel("Name").fill("Calculus I");
  await dialog.getByRole("combobox", { name: "Move under" }).click();
  await page.getByRole("option", { name: "Maths › Algebra" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(main.getByRole("button", { name: "Edit Calculus I" })).toBeVisible();
  await expect
    .poll(names)
    .toEqual([expect.stringContaining("Maths"), expect.stringContaining("Algebra"), "Calculus I"]);

  // A topic cannot be moved into its own subtree: Maths is not offered under Calculus I.
  await main.getByRole("button", { name: "Edit Maths" }).click();
  await dialog.getByRole("combobox", { name: "Move under" }).click();
  await expect(page.getByRole("option", { name: "Maths › Algebra" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  await main.getByRole("button", { name: "Delete Maths" }).click();
  await expect(dialog).toContainText("2 topics under it");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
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
  await dialog.getByRole("button", { name: `Use ${aptitude}` }).click();
  await expect(main.getByRole("button", { name: `Edit ${aptitude}`, exact: true })).toBeVisible();
  await expect(main.getByText("Verbal Aptitude")).toBeVisible();

  // The same template again is a second, labelled copy.
  await main.getByRole("button", { name: "Start from a template" }).click();
  await dialog.getByRole("button", { name: `Use ${aptitude}` }).click();
  await expect(
    main.getByRole("button", { name: `Edit ${aptitude} (copy 2)`, exact: true }),
  ).toBeVisible();

  // Changing one copy leaves the other alone.
  await main.getByRole("button", { name: `Edit ${aptitude}`, exact: true }).click();
  await dialog.getByLabel("Name").fill("My aptitude");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(main.getByRole("button", { name: "Edit My aptitude", exact: true })).toBeVisible();
  await expect(
    main.getByRole("button", { name: `Edit ${aptitude} (copy 2)`, exact: true }),
  ).toBeVisible();

  // Leave nothing behind for the tests that follow.
  for (const name of ["My aptitude", `${aptitude} (copy 2)`]) {
    await main.getByRole("button", { name: `Delete ${name}`, exact: true }).click();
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
  for (const topic of ["Optics", "Mechanics"]) {
    await main.getByRole("button", { name: "Add a topic under Physics" }).click();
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
  await main.getByRole("button", { name: "Revise all under Physics" }).click();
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

  await main.getByRole("button", { name: "Delete Physics" }).click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(main.getByText("No syllabus yet")).toBeVisible();
});
