import { expect, test } from "@playwright/test";

// The browser edition belongs to the hosted site only (ADR 0021).
test("a local install does not serve the browser edition", async ({ request }) => {
  const response = await request.get("/app");
  expect(response.status()).toBe(404);
});
