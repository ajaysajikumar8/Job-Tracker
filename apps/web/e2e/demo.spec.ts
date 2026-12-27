import { expect, type Page, test } from "@playwright/test";

const SCREENS = [
  { path: "/dashboard", heading: "Dashboard" },
  { path: "/government", heading: "Government" },
  { path: "/private", heading: "Private / IT" },
  { path: "/backlog", heading: "Backlog" },
  { path: "/learn", heading: "Learn" },
  { path: "/backlog/duplicates", heading: "Possible duplicates" },
  { path: "/profile", heading: "Profile" },
  { path: "/settings/backups", heading: "Backups" },
  { path: "/settings/restore", heading: "Restore" },
  { path: "/settings/recovery-key", heading: "Recovery key" },
  { path: "/settings/ai", heading: "AI" },
  { path: "/settings/scraper", heading: "Job scraper" },
  { path: "/settings/clipper", heading: "Browser clipper" },
];

/** Collects what a page does wrong: console errors, uncaught errors and requests to other origins. */
function watch(page: Page, origin: string) {
  const problems: string[] = [];
  page.on("console", (message) => {
    // The app has no icon yet, so every browser asks for /favicon.ico and gets a 404.
    const isFavicon = message.location().url.endsWith("/favicon.ico");
    if (message.type() === "error" && !isFavicon) problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith("data:") && !url.startsWith(origin)) problems.push(`request to ${url}`);
  });
  return problems;
}

async function firstJobUrl(page: Page, list: string) {
  await page.goto(list);
  const link = page.locator('tbody a[href^="/jobs/"]').first();
  await link.click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]+$/);
}

test.describe("the demo", () => {
  test("every screen loads with the banner, a heading and no errors", async ({ page, baseURL }) => {
    const problems = watch(page, baseURL as string);
    for (const { path, heading } of SCREENS) {
      await page.goto(path);
      await expect(page.getByText("This is a read-only demo.")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }
    expect(problems).toEqual([]);
  });

  test("on a phone the menu stays closed until opened, then closes after a choice", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard");
    const primary = page.getByRole("navigation", { name: "Primary" });
    await expect(primary).toBeHidden();
    await page.getByRole("button", { name: "Menu" }).click();
    await expect(primary).toBeVisible();
    await primary.getByRole("link", { name: "Backlog" }).click();
    await expect(page).toHaveURL(/\/backlog$/);
    await expect(primary).toBeHidden();
  });

  test("the landing page introduces the app and opens the demo", async ({ page, baseURL }) => {
    const problems = watch(page, baseURL as string);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/", "/about"]) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { level: 1, name: /keep every last date in view/ }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        390,
      );
    }
    await page.getByRole("link", { name: "Open the live demo" }).first().click();
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(problems).toEqual([]);
  });

  test("each part of the dashboard lands where it was cut from", async ({ page }) => {
    await page.goto("/");
    const assembly = page.locator(".assembly");
    await assembly.evaluate((element) =>
      scrollTo({
        top: element.getBoundingClientRect().top + scrollY + innerHeight * 0.8,
        behavior: "instant",
      }),
    );
    await expect(assembly).toHaveCSS("--p", "1");
    const gaps = await assembly.evaluate((element) => {
      const screen = element.querySelector(".screen")?.getBoundingClientRect() as DOMRect;
      return [...element.querySelectorAll(".piece")].flatMap((piece) => {
        const picture = [...piece.querySelectorAll("img")].find((image) => image.offsetWidth > 0);
        const box = (picture as HTMLElement).getBoundingClientRect();
        return [box.left - screen.left, box.top - screen.top, box.width - screen.width];
      });
    });
    expect(gaps).toHaveLength(24);
    for (const gap of gaps) expect(Math.abs(gap)).toBeLessThan(1);
  });

  test("the showcase plays by itself, whatever the scrolling", async ({ page }) => {
    test.slow();
    await page.goto("/");
    const tour = page.getByRole("region", { name: "How it works" });
    const tab = (name: string) => tour.getByRole("button", { name });
    await tour.evaluate((element) => element.scrollIntoView({ behavior: "instant" }));
    await page.mouse.wheel(0, 60);
    await expect(tour.getByText(/wait in the Backlog/)).toBeVisible();
    await expect(tour.getByText(/asks before adding it twice/)).toBeVisible();
    await expect(tab("Backlog")).toHaveAttribute("aria-pressed", "true");
    await expect(tab("Government")).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });

    await tab("Pause").click();
    await page.waitForTimeout(5000);
    await expect(tour.getByText(/Every government job/)).toBeVisible();
    await tab("Play").click();
    await expect(tour.getByText(/never a pass/)).toBeVisible();
  });

  test("a tab plays its own scene and then waits", async ({ page }) => {
    await page.goto("/");
    const tour = page.getByRole("region", { name: "How it works" });
    await tour.getByRole("button", { name: "Private" }).click();
    // The new screen fades in over the one that was showing, not over any other.
    await expect(tour.locator(".shot-under")).toHaveAttribute("data-shot", /^backlog/);
    await expect(tour.locator(".shot-on")).toHaveAttribute("data-shot", "private-before");
    await expect(tour.getByText(/With AI on/)).toBeVisible({ timeout: 10_000 });
    await expect(tour.getByRole("button", { name: "Play" })).toBeVisible({ timeout: 10_000 });
    await expect(tour.getByRole("button", { name: "Private" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("with reduced motion the showcase shows still results", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const tour = page.getByRole("region", { name: "How it works" });
    await expect(tour.getByText(/asks before adding it twice/)).toBeVisible();
    await expect(tour.locator(".cursor")).toHaveCount(0);
    await expect(tour.getByRole("button", { name: "Pause" })).toHaveCount(0);
    await tour.getByRole("button", { name: "Learn" }).click();
    await expect(tour.getByText(/comes back for revision/)).toBeVisible();
  });

  test("only the landing page is offered to search engines", async ({ page, request }) => {
    await page.goto("/");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /open-job-tracker\.vercel\.app\/?$/,
    );
    const data = await page.locator('script[type="application/ld+json"]').textContent();
    expect(JSON.parse(data as string)["@graph"]).toHaveLength(3);
    await expect(page.getByRole("link", { name: "Ajay Sajikumar" })).toHaveAttribute(
      "href",
      "https://ajay-sajikumar.vercel.app/",
    );
    await page.goto("/dashboard");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    expect(await (await request.get("/robots.txt")).text()).toContain("sitemap.xml");
    expect(await (await request.get("/sitemap.xml")).text()).toContain("<loc>");
  });

  test("shows the invented tracker", async ({ page }) => {
    // While a screen streams in, a second copy of its content can sit hidden outside <main> for
    // a moment, so text on those screens is looked for inside it.
    const main = page.getByRole("main");
    await page.goto("/dashboard");
    await expect(main.getByText("14 government · 22 private")).toBeVisible();

    await page.goto("/private");
    await expect(main.getByText("22 jobs")).toBeVisible();
    await expect(main.locator("tbody tr")).toHaveCount(22);

    await page.goto("/government");
    await expect(main.getByText("14 jobs")).toBeVisible();

    await page.goto("/profile");
    await expect(page.getByText("Karnataka")).toBeVisible();
  });

  test("a private job shows its sample fit and skills", async ({ page }) => {
    await firstJobUrl(page, "/private");
    await expect(page.getByText("A sample score, written by hand for this demo.")).toBeVisible();
    await expect(page.getByText("Sample skills, written by hand for this demo.")).toBeVisible();
  });

  test("the dashboard says which skill to learn next", async ({ page }) => {
    await page.goto("/dashboard");
    const panel = page.locator("section[aria-labelledby=next-skill]");
    await expect(panel.getByRole("listitem").first()).toContainText("Needed by");
  });

  test("shows the study plan and the seats by category, neither of them editable", async ({
    page,
  }) => {
    const main = page.getByRole("main");
    await page.goto("/learn");
    await expect(main.getByText("3 / 4 done · 75% · 2 due")).toBeVisible();
    await expect(main.getByRole("button", { name: /^(Actions|Add|Start)/ })).toHaveCount(0);
    await main.getByRole("link", { name: "Programming and data structures" }).click();
    await expect(main.getByRole("checkbox", { name: "Mark Recursion done" })).toBeDisabled();
    await expect(main.getByRole("button", { name: /^(Add|Edit|Delete|Revise|Start)/ })).toHaveCount(
      0,
    );

    await page.goto("/government");
    await main.getByRole("link", { name: "Data Entry Supervisor" }).click();
    const seats = main.getByRole("region", { name: "Vacancies by category" });
    await expect(seats.getByRole("row", { name: /OBC your category 6/ })).toBeVisible();
    await expect(
      seats.getByText("The categories add up to 24, but the total is 25."),
    ).toBeVisible();
    await expect(seats.getByRole("link")).toHaveCount(0);
  });

  test("a government job shows its eligibility checks", async ({ page }) => {
    await firstJobUrl(page, "/government");
    await expect(page.getByRole("heading", { name: "Eligibility" })).toBeVisible();
  });

  test("the Backlog holds invented items and shows the duplicate check", async ({ page }) => {
    const main = page.getByRole("main");
    await page.goto("/backlog");
    await expect(main.getByText("6 items waiting")).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Accept|Reject)/ })).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: /^Select/ }).first()).toBeDisabled();

    await page.getByRole("link", { name: "Compare them" }).click();
    await expect(main.getByText("1 group to decide")).toBeVisible();
    for (const name of [/^Reject/, /^Keep both/, /^Update job/]) {
      await expect(page.getByRole("button", { name })).toBeDisabled();
    }
    await expect(page.getByRole("link", { name: /^Review/ })).toHaveCount(0);
  });

  test("every control that changes data is disabled", async ({ page }) => {
    await page.goto("/private");
    await expect(page.getByRole("button", { name: "Add a job" })).toBeDisabled();

    await firstJobUrl(page, "/private");
    for (const name of ["Edit", "Delete", "Move"]) {
      await expect(page.getByRole("button", { name, exact: true })).toBeDisabled();
    }

    await page.goto("/profile");
    await expect(page.getByRole("button", { name: "Edit profile" })).toBeDisabled();

    await page.goto("/settings/scraper");
    await expect(page.getByText("The demo fetches nothing.")).toBeVisible();

    await page.goto("/jobs/new?sector=PRIVATE");
    await expect(page.getByText("Not available in the demo")).toBeVisible();
  });

  test("the server refuses writes and downloads", async ({ request }) => {
    const refused = [
      await request.post("/api/restore/upload", { data: "x" }),
      await request.post("/api/recovery-key"),
      await request.get("/api/restore/status"),
      await request.get("/api/backups/anything.zip"),
      await request.post("/api/clips", { data: {} }),
    ];
    expect(refused.map((response) => response.status())).toEqual([403, 403, 403, 403, 403]);
  });

  test("no page may be put in a frame", async ({ request }) => {
    for (const path of ["/", "/government", "/api/health"]) {
      const headers = (await request.get(path)).headers();
      expect(headers["content-security-policy"]).toBe("frame-ancestors 'none'");
      expect(headers["x-frame-options"]).toBe("DENY");
    }
  });

  test("the browser only ever talks to the app", async ({ page, baseURL }) => {
    const problems = watch(page, baseURL as string);
    await firstJobUrl(page, "/private");
    await page.goto("/government");
    expect(problems.filter((p) => p.startsWith("request to"))).toEqual([]);
  });
});
