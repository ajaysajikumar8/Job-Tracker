import { readFile, writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

// The browser edition (ADR 0021). Every test has a new browser context, so an empty IndexedDB.

async function open(page: Page) {
  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1, name: "My applications" })).toBeVisible();
}

async function choose(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function add(
  page: Page,
  organisation: string,
  title: string,
  more: Record<string, string> = {},
) {
  await page.getByRole("button", { name: "Add application" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Organisation").fill(organisation);
  await dialog.getByLabel("Role").fill(title);
  for (const [label, value] of Object.entries(more)) await dialog.getByLabel(label).fill(value);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
}

const list = (page: Page) => page.getByRole("list", { name: "All applications" });
const card = (page: Page, title: string) =>
  list(page).getByRole("listitem").filter({ hasText: title });

async function clearSamples(page: Page) {
  await page.getByRole("button", { name: "Clear and add my own" }).click();
  await page.getByRole("button", { name: "Remove sample data" }).click();
  await expect(page.getByText("You are looking at sample applications.")).toBeHidden();
}

const dataTab = (page: Page) => page.getByRole("button", { name: "Your data" }).click();

async function exportFile(page: Page) {
  await dataTab(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const path = await (await download).path();
  const key = await page.getByLabel("Recovery key", { exact: true }).inputValue();
  return { path, key, contents: await readFile(path, "utf8") };
}

async function importFile(page: Page, path: string, key: string, mode: "Merge" | "Replace") {
  await page.getByLabel("Export file").setInputFiles(path);
  await page.getByLabel("Key for this file").fill(key);
  if (mode === "Merge") {
    await page.getByRole("button", { name: "Merge with this device" }).click();
  } else {
    await page.getByRole("button", { name: "Replace everything" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Replace" }).click();
  }
}

test("arriving from the landing page sends nothing typed, and calls no other site", async ({
  page,
  baseURL,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    requests.push(`${request.url()} ${request.postData() ?? ""}`);
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Use it in your browser" }).first().click();
  await expect(page).toHaveURL(/\/app$/);
  requests.length = 0;

  await add(page, "Zebrawood Holdings", "Quokka Wrangler", { Notes: "marmalade" });
  await page.getByLabel("Search").fill("Zebrawood");
  await expect(card(page, "Quokka Wrangler")).toBeVisible();
  await page.waitForLoadState("networkidle");

  expect(requests.filter((line) => /zebrawood|quokka|marmalade/i.test(line))).toEqual([]);
  expect(requests.filter((line) => !line.startsWith(baseURL as string))).toEqual([]);
  expect(page.url()).toBe(`${baseURL}/app`);
});

test("the page may only connect to its own site", async ({ request }) => {
  const policy = (await request.get("/app")).headers()["content-security-policy"];
  expect(policy).toContain("connect-src 'self'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).not.toContain("unsafe-eval");
});

test("opens with sample data, a deadline and a follow-up, with no console errors", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("console", (m) => {
    // As in the demo: there is no /favicon.ico, only the SVG icon.
    const isFavicon = m.location().url.endsWith("/favicon.ico");
    if (m.type() === "error" && !isFavicon) problems.push(m.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  await open(page);
  await expect(page.getByText("You are looking at sample applications.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Closing next" })).toContainText(
    "Coastal Ports Trust",
  );
  await expect(page.getByRole("region", { name: "Follow up" })).toContainText("Lumen Ledger");
  await expect(list(page).getByRole("listitem")).toHaveCount(5);
  expect(problems).toEqual([]);
});

test("add, edit, move, reject and delete, all kept across a reload", async ({ page }) => {
  await open(page);
  await clearSamples(page);
  await expect(page.getByRole("heading", { name: "Nothing tracked yet" })).toBeVisible();

  await add(page, "Acme", "Engineer", { "Last date": "2030-01-15" });
  await page.getByRole("button", { name: "Edit Engineer" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Role").fill("Senior Engineer");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(card(page, "Senior Engineer")).toBeVisible();

  await page.getByRole("button", { name: "Edit Senior Engineer" }).click();
  await dialog.getByRole("button", { name: "Move to Applied" }).click();
  await expect(card(page, "Senior Engineer")).toContainText("Applied");
  await page.reload();
  await expect(card(page, "Senior Engineer")).toContainText("Applied");

  await page.getByRole("button", { name: "Edit Senior Engineer" }).click();
  await choose(page, "Why did it end?", "No response");
  await dialog.getByRole("button", { name: "Move to Rejected" }).click();
  await expect(card(page, "Senior Engineer")).toContainText("Rejected");

  await page.getByRole("button", { name: "Edit Senior Engineer" }).click();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete application" }).click();
  // The closed form takes its history entry with it, a moment later.
  await expect.poll(() => page.evaluate(() => Boolean(history.state?.trackerForm))).toBe(false);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Nothing tracked yet" })).toBeVisible();
});

test("a bad entry is explained and not saved", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add application" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Link").fill("javascript:alert(1)");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("Enter the organisation")).toBeVisible();
  await expect(dialog.getByText("Enter a web address starting with https://")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(list(page).getByRole("listitem")).toHaveCount(5);
});

test("search, filters and follow-up done", async ({ page }) => {
  await open(page);
  await choose(page, "Sector", "Government");
  await expect(list(page).getByRole("listitem")).toHaveCount(3);
  await choose(page, "Stage", "Assessment");
  await expect(list(page).getByRole("listitem")).toHaveCount(1);
  await page.getByLabel("Search").fill("nothing like this");
  await expect(page.getByText("No application matches.")).toBeVisible();

  await page.getByRole("button", { name: "Followed up on Frontend Developer" }).click();
  await expect(page.getByRole("region", { name: "Follow up" })).toBeHidden();
});

test("clearing keeps what you added, and the sample can come back", async ({ page }) => {
  await open(page);
  await add(page, "Mine", "My role");
  await page.getByRole("button", { name: "Edit Software Engineer" }).click();
  await page.getByRole("dialog").getByLabel("Notes").fill("this one is real");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Clear and add my own" }).click();
  await expect(page.getByRole("dialog")).toContainText("4 sample applications go");
  await expect(page.getByRole("dialog")).toContainText("ones you added or edited stay");
  await page.getByRole("button", { name: "Remove sample data" }).click();
  await expect(list(page).getByRole("listitem")).toHaveCount(2);
  await dataTab(page);
  await page.getByRole("button", { name: "Load sample data again" }).click();
  await page.getByRole("button", { name: "Applications" }).click();
  await expect(list(page).getByRole("listitem")).toHaveCount(7);
});

test("export, delete everything, then restore with the key", async ({ page }) => {
  await open(page);
  await clearSamples(page);
  await add(page, "Kept Org", "Kept role", { Notes: "very private" });
  const { path, key, contents } = await exportFile(page);
  expect(key).toMatch(/^[0-9a-f]{64}$/);
  expect(contents).not.toContain("Kept Org");

  await page.getByRole("button", { name: "Delete my data" }).click();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByText("You are looking at sample applications.")).toBeVisible();
  await clearSamples(page);

  await dataTab(page);
  await importFile(page, path, "0".repeat(64), "Replace");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("key is wrong");
  await importFile(page, path, key, "Replace");
  await expect(page.getByText("Your data was replaced.").first()).toBeVisible();
  await page.getByRole("button", { name: "Applications" }).click();
  await expect(card(page, "Kept role")).toBeVisible();
  await expect(list(page).getByRole("listitem")).toHaveCount(1);
});

test("a file that is not an export changes nothing", async ({ page }, testInfo) => {
  const junk = testInfo.outputPath("junk.json");
  await writeFile(junk, "not an export");
  await open(page);
  await dataTab(page);
  await importFile(page, junk, "0".repeat(64), "Merge");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("not a tracker export");
  await page.getByRole("button", { name: "Applications" }).click();
  await expect(list(page).getByRole("listitem")).toHaveCount(5);
});

test("two devices stay in step by merging export files", async ({ browser, baseURL }) => {
  const device = async () => {
    const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await open(page);
    await clearSamples(page);
    return page;
  };
  const tab = (page: Page) => page.getByRole("button", { name: "Applications" }).click();
  const merge = async (from: Page, to: Page, message: string) => {
    const { path, key } = await exportFile(from);
    await dataTab(to);
    await importFile(to, path, key, "Merge");
    await expect(to.getByText(message).first()).toBeVisible();
    await tab(from);
    await tab(to);
  };
  const phone = await device();
  const laptop = await device();
  await add(phone, "Phone Org", "From phone");
  await add(laptop, "Laptop Org", "From laptop");
  await merge(phone, laptop, "Merged: 1 added, 0 updated, 0 removed.");
  await merge(laptop, phone, "Merged: 1 added, 0 updated, 0 removed.");

  // A stage change on one, then a later note and a deletion on the other.
  await laptop.getByRole("button", { name: "Edit From phone" }).click();
  await laptop.getByRole("dialog").getByRole("button", { name: "Move to Applied" }).click();
  await phone.getByRole("button", { name: "Edit From phone" }).click();
  await phone.getByRole("dialog").getByLabel("Notes").fill("written later");
  await phone.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await phone.getByRole("button", { name: "Edit From laptop" }).click();
  await phone.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await phone.getByRole("button", { name: "Delete application" }).click();

  await merge(phone, laptop, "Merged: 0 added, 1 updated, 1 removed.");
  await expect(list(laptop).getByRole("listitem")).toHaveCount(1);
  await expect(card(laptop, "From phone")).toContainText("Applied");
  await laptop.getByRole("button", { name: "Edit From phone" }).click();
  await expect(laptop.getByRole("dialog").getByLabel("Notes")).toHaveValue("written later");
});

test("moving a stage keeps what was typed in the same dialog", async ({ page }) => {
  await open(page);
  await clearSamples(page);
  await add(page, "Acme", "Engineer");
  await page.getByRole("button", { name: "Edit Engineer" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Notes").fill("do not lose me");
  await dialog.getByRole("button", { name: "Move to Applied" }).click();
  await expect(card(page, "Acme")).toContainText("Applied");
  await page.getByRole("button", { name: "Edit Engineer" }).click();
  await expect(dialog.getByLabel("Notes")).toHaveValue("do not lose me");
});

test("an edit in one tab is not undone by an older dialog in another", async ({
  page,
  context,
}) => {
  await open(page);
  await clearSamples(page);
  await add(page, "Acme", "Engineer");
  const second = await context.newPage();
  await open(second);
  await page.getByRole("button", { name: "Edit Engineer" }).click();

  await second.getByRole("button", { name: "Edit Engineer" }).click();
  await second.getByRole("dialog").getByLabel("Notes").fill("from the second tab");
  await second.getByRole("dialog").getByRole("button", { name: "Save" }).click();

  await page.getByRole("dialog").getByLabel("Role").fill("Lead");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Edit Lead" }).click();
  await expect(page.getByRole("dialog").getByLabel("Notes")).toHaveValue("from the second tab");

  // Deleted in the other tab: the open dialog closes, and cannot turn into a second copy.
  await second.getByRole("button", { name: "Edit Lead" }).click();
  await second.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await second.getByRole("button", { name: "Delete application" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("closing a dialog puts focus back on what opened it", async ({ page }) => {
  await open(page);
  const opener = page.getByRole("button", { name: "Edit Software Engineer" });
  await opener.click();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(opener).toBeFocused();
});

test("the day moves on when the app is resumed", async ({ page }) => {
  await page.clock.install({ time: new Date("2030-03-10T10:00:00") });
  await open(page);
  const closing = page.getByRole("region", { name: "Closing next" });
  await expect(closing).toContainText("in 2 days");
  await page.clock.setSystemTime(new Date("2030-03-11T10:00:00"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(closing).toContainText("tomorrow");
});

test("a half-typed date is not saved as no date", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add application" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Organisation").fill("Acme");
  await dialog.getByLabel("Role").fill("Engineer");
  await dialog.getByLabel("Last date").pressSequentially("12");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("Finish the date, or clear it")).toBeVisible();
});

test("two open tabs do not overwrite each other", async ({ page, context }) => {
  await open(page);
  await clearSamples(page);
  const second = await context.newPage();
  await open(second);
  await add(page, "First", "From the first tab");
  await add(second, "Second", "From the second tab");
  await page.reload();
  await expect(list(page).getByRole("listitem")).toHaveCount(2);
  await expect(list(second).getByRole("listitem")).toHaveCount(2);
});

test("works offline after one visit", async ({ page, context }) => {
  await open(page);
  await expect(page.locator("main[data-offline-ready]")).toBeAttached();
  await context.setOffline(true);
  await page.reload();
  await add(page, "Offline Org", "Offline role");
  await expect(card(page, "Offline role")).toBeVisible();
  await dataTab(page);
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeVisible();
});

test("says how the data is kept, and can be installed", async ({ page, request }) => {
  await open(page);
  await dataTab(page);
  for (const text of [
    "not encrypted on this device",
    "Clearing your browser data deletes it",
    "cannot be recovered",
  ]) {
    await expect(page.getByText(text)).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Report a bug" })).toHaveAttribute(
    "href",
    /issues\/new$/,
  );
  await expect(page.getByRole("link", { name: "Install the full version" })).toBeVisible();

  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await expect(page.locator('link[rel="icon"]')).toHaveCount(1);
  const manifest = await (await request.get("/app.webmanifest")).json();
  expect(manifest).toMatchObject({ start_url: "/app", display: "standalone" });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).status()).toBe(200);
});

test("nothing scrolls sideways on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  await add(page, "An organisation with a rather long name indeed", "x".repeat(120));
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await width()).toBeLessThanOrEqual(320);
  await page.getByRole("button", { name: /^Edit x/ }).click();
  expect(await width()).toBeLessThanOrEqual(320);
  await page.getByRole("button", { name: "Close" }).click();
  await dataTab(page);
  expect(await width()).toBeLessThanOrEqual(320);
});

/** Replaces what the browser holds, then reloads as a later visit would. */
async function store(page: Page, value: unknown) {
  // Only once the app has made its database, or this would make an empty one.
  await expect(page.getByRole("button", { name: "Your data" })).toBeVisible();
  await page.evaluate(
    (held) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("job-tracker", 1);
        request.onsuccess = () => {
          const tx = request.result.transaction("state", "readwrite");
          tx.objectStore("state").put(held, "state");
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      }),
    value,
  );
  await page.reload();
}

const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        const request = indexedDB.open("job-tracker", 1);
        request.onsuccess = () => {
          const read = request.result.transaction("state").objectStore("state").get("state");
          read.onsuccess = () => resolve(read.result);
        };
      }),
  );

test("damaged saved data can be downloaded, then deleted", async ({ page }) => {
  await open(page);
  await store(page, { version: 1, mark: "kingfisher", recoveryKey: "ab".repeat(32) });
  await expect(page.getByText("Your saved data is damaged")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download a copy" }).click();
  const copy = await readFile(await (await download).path(), "utf8");
  expect(copy).toContain("kingfisher");

  await page.getByRole("button", { name: "Delete it and start again" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByText("You are looking at sample applications.")).toBeVisible();
});

test("data from a newer version is left alone", async ({ page }) => {
  await open(page);
  const newer = { version: 2, mark: "kingfisher" };
  await store(page, newer);
  await expect(page.getByText("saved by a newer version")).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete it and start again" })).toHaveCount(0);
  expect(await stored(page)).toEqual(newer);
});

test("closing with typed text asks first", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add application" }).click();
  const form = page.getByRole("dialog", { name: "Add application" });
  await form.getByLabel("Organisation").fill("Heron Works");

  await page.keyboard.press("Escape");
  const ask = page.getByRole("dialog", { name: "Discard your changes?" });
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(form.getByLabel("Organisation")).toHaveValue("Heron Works");

  await form.getByRole("button", { name: "Close" }).click();
  await ask.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a half-typed date is kept too, and an untouched form just closes", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add application" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Add application" }).click();
  const date = page.getByRole("dialog").getByLabel("Last date");
  await date.focus();
  await page.keyboard.type("1");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Keep editing" }).click();
  expect(await date.evaluate((input: HTMLInputElement) => input.validity.badInput)).toBe(true);
});

test("Escape on the delete question goes back to the form", async ({ page }) => {
  await open(page);
  await add(page, "Heron Works", "Fitter");
  await page.getByRole("button", { name: "Edit Fitter" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Edit application" })).toBeVisible();
});

test("a reminder shows until your own entries are exported", async ({ page }) => {
  await open(page);
  const reminder = page.getByText("Some changes are not in an export yet.");
  await expect(reminder).toBeHidden();
  await add(page, "Heron Works", "Fitter");
  await expect(reminder).toBeVisible();

  await page.getByRole("button", { name: "Go to export" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await download;
  // The page cannot know the file was saved until it is told.
  await page.getByRole("button", { name: "Applications" }).click();
  await expect(reminder).toBeVisible();
  await page.getByRole("button", { name: "Go to export" }).click();
  const again = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await again;
  await page.getByRole("button", { name: "I saved the file and the key" }).click();
  await page.getByRole("button", { name: "Applications" }).click();
  await expect(reminder).toBeHidden();
  await page.reload();
  await expect(card(page, "Fitter")).toBeVisible();
  await expect(reminder).toBeHidden();
});

test("says what happens to data", async ({ page }) => {
  await open(page);
  await dataTab(page);
  await expect(page.getByRole("heading", { name: "Privacy" })).toBeVisible();
  await expect(page.getByText("IP address")).toBeVisible();
});

const form = (page: Page) => page.getByRole("dialog", { name: /application$/ });

test("a double-click on Done clears one follow-up", async ({ page }) => {
  await open(page);
  await clearSamples(page);
  await add(page, "Org", "First", { "Follow up on": "2020-01-01" });
  await add(page, "Org", "Second", { "Follow up on": "2020-01-02" });
  await page.getByRole("button", { name: "Followed up on First" }).dblclick();
  await expect(page.getByRole("button", { name: "Followed up on First" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Followed up on Second" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Follow up" })).toBeFocused();
});

test("a half-typed date survives the delete question", async ({ page }) => {
  await open(page);
  await add(page, "Org", "Dated", { "Last date": "2031-05-05" });
  await page.getByRole("button", { name: "Edit Dated" }).click();
  const date = form(page).getByLabel("Last date");
  await date.focus();
  await page.keyboard.press("Delete");
  await form(page).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await form(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Finish the date, or clear it")).toBeVisible();
});

test("an error off screen is brought into view", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 500 });
  await open(page);
  await page.getByRole("button", { name: "Add application" }).click();
  await form(page).getByRole("button", { name: "Save" }).click();
  await expect(form(page).getByLabel("Organisation")).toBeFocused();
  await expect(form(page).getByLabel("Organisation")).toBeInViewport();
});

test("browser Back asks before dropping typed text", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add application" }).click();
  await form(page).getByLabel("Organisation").fill("Heron Works");
  for (let i = 0; i < 2; i++) {
    await page.goBack();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(form(page).getByLabel("Organisation")).toHaveValue("Heron Works");
  }
  await page.goBack();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/app$/);
});

test("reload warns about typed text", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add application" }).click();
  await form(page).getByLabel("Organisation").fill("Heron Works");
  const warned = page.waitForEvent("dialog");
  page.evaluate(() => location.reload()).catch(() => {});
  const warning = await warned;
  expect(warning.type()).toBe("beforeunload");
  await warning.dismiss();
});

test("a double-click that opens the form does not close it", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add application" }).dblclick();
  await expect(form(page)).toBeVisible();
});

test("says so when another tab deletes what is being typed in", async ({ page, context }) => {
  await open(page);
  await add(page, "Org", "Shared");
  await page.getByRole("button", { name: "Edit Shared" }).click();
  await form(page).getByLabel("Notes").fill("typing");
  const other = await context.newPage();
  await open(other);
  await other.getByRole("button", { name: "Edit Shared" }).click();
  await form(other).getByRole("button", { name: "Delete" }).click();
  await other.getByRole("button", { name: "Delete application" }).click();
  await expect(page.getByText("That application was removed elsewhere")).toBeVisible();
});

test("damaged data keeps what can still be read", async ({ page }) => {
  await open(page);
  await add(page, "Org", "Survivor");
  const held = (await stored(page)) as { records: unknown[] };
  await store(page, { ...held, records: [...held.records, { id: "bad" }] });
  await page.getByRole("button", { name: /^Keep the \d+ that can be read/ }).click();
  await expect(page.getByRole("dialog")).toContainText("removed for good: 1");
  await page.getByRole("button", { name: "Keep the rest" }).click();
  await expect(card(page, "Survivor")).toBeVisible();
});

test("choosing a file again starts afresh", async ({ page }) => {
  await open(page);
  await add(page, "Org", "Role");
  const file = await exportFile(page);
  await page.getByLabel("Export file").setInputFiles(file.path);
  const chooser = page.waitForEvent("filechooser");
  await page.getByLabel("Export file").click();
  await chooser;
  await expect(page.getByLabel("Export file")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Merge with this device" })).toBeDisabled();
});

test("opens offline with anything after the address", async ({ page, context }) => {
  await open(page);
  await expect(page.locator("main[data-offline-ready]")).toBeVisible();
  await context.setOffline(true);
  await page.goto("/app?utm_source=x");
  await expect(page.getByRole("heading", { level: 1, name: "My applications" })).toBeVisible();
});

test("the day moves on while the page stays open", async ({ page }) => {
  await page.clock.install({ time: new Date("2030-03-10T23:59:00") });
  await open(page);
  const closing = page.getByRole("region", { name: "Closing next" });
  await expect(closing).toContainText("in 2 days");
  await page.clock.runFor("02:00");
  await expect(closing).toContainText("tomorrow");
});

test("an export waiting to be confirmed survives a tab switch", async ({ page }) => {
  await open(page);
  await add(page, "Org", "Role");
  await exportFile(page);
  await page.getByRole("button", { name: "Applications" }).click();
  await dataTab(page);
  await page.getByRole("button", { name: "I saved the file and the key" }).click();
  await page.getByRole("button", { name: "Applications" }).click();
  await expect(page.getByText("Some changes are not in an export yet.")).toBeHidden();
});

test("cancelling the delete question gives focus back", async ({ page }) => {
  await open(page);
  await add(page, "Org", "Role");
  await page.getByRole("button", { name: "Edit Role" }).click();
  const remove = form(page).getByRole("button", { name: "Delete" });
  await remove.click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(remove).toBeFocused();
});

test("the selected tab looks different from the other", async ({ page }) => {
  await open(page);
  const fill = (name: string) =>
    page
      .getByRole("button", { name, exact: true })
      .evaluate((button) => getComputedStyle(button).backgroundColor);
  expect(await fill("Applications")).not.toBe(await fill("Your data"));
});

test.describe("layout", () => {
  const box = async (page: Page, name: string) =>
    (await page.getByRole("button", { name, exact: true }).boundingBox()) as {
      y: number;
      height: number;
    };

  for (const [width, height] of [
    [1366, 768],
    [390, 844],
  ] as const) {
    test(`Save is on screen when the edit dialog opens at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await page
        .getByRole("button", { name: /^Edit / })
        .first()
        .click();
      await expect(page.getByRole("dialog").getByRole("button", { name: "Save" })).toBeInViewport({
        ratio: 1,
      });
    });
  }

  test("a field with an error is not under the dialog's buttons", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 500 });
    await open(page);
    await page
      .getByRole("button", { name: /^Edit / })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Link").fill("nope");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByLabel("Link")).toBeFocused();
    const message = await dialog.getByRole("alert").boundingBox();
    const save = await dialog.getByRole("button", { name: "Save" }).boundingBox();
    expect((message?.y ?? 0) + (message?.height ?? 0)).toBeLessThanOrEqual(save?.y ?? 0);
  });

  test("buttons and fields are tall enough to tap, and Notes keeps its height", async ({
    page,
  }) => {
    await open(page);
    expect((await box(page, "Add application")).height).toBeGreaterThanOrEqual(44);
    await page.getByRole("button", { name: "Add application" }).click();
    const dialog = page.getByRole("dialog");
    for (const label of ["Organisation", "Sector"]) {
      const field = await dialog.getByLabel(label).boundingBox();
      expect(field?.height).toBeGreaterThanOrEqual(44);
    }
    expect((await box(page, "Close")).height).toBeGreaterThanOrEqual(44);
    expect((await dialog.getByLabel("Notes").boundingBox())?.height).toBeGreaterThanOrEqual(100);
  });

  test("a turned phone does not zoom into a field", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await open(page);
    await expect(page.getByLabel("Search")).toHaveCSS("font-size", "16px");
  });

  test("a dimmed button says why", async ({ page }) => {
    await open(page);
    await dataTab(page);
    await expect(
      page.getByRole("button", { name: "Export", exact: true }),
    ).toHaveAccessibleDescription(/Nothing to export yet/);
    await expect(
      page.getByRole("button", { name: "Merge with this device" }),
    ).toHaveAccessibleDescription("Choose a file first.");
  });

  test("on a wide screen the explanations sit beside Export", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await open(page);
    await dataTab(page);
    const top = async (name: string) =>
      (await page.getByRole("heading", { name, exact: true }).boundingBox())?.y ?? 0;
    expect(Math.abs((await top("Export")) - (await top("How your data is kept")))).toBeLessThan(10);
  });

  test("a message does not cover the last buttons", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await open(page);
    await dataTab(page);
    await page.getByRole("button", { name: "Load sample data again" }).click();
    await expect(page.getByText("Sample data loaded.").first()).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.getByRole("button", { name: "Delete my data" }).click({ timeout: 2000 });
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("there is a way back to the home page", async ({ page }) => {
    await open(page);
    await page.getByRole("link", { name: "Job Tracker", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});
