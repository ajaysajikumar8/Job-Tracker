import { describe, expect, it } from "vitest";
import { type Draft, fromPayload, isWebAddress, toForm, toPayload } from "./draft";

const draft = (form: Partial<Draft["form"]> = {}): Draft => ({
  id: "2f1c8a52-3b1e-4d0a-9c53-0f5a1f6f7b10",
  sourceUrl: "https://jobs.example.test/1",
  readable: true,
  form: { ...toForm({ title: "Clerk" }), ...form },
});

describe("the popup form", () => {
  it("leaves blank fields out and turns the count into a number", () => {
    expect(toPayload(draft({ organization: "  ", vacancies: " 12 " }))).toEqual({
      ok: true,
      payload: {
        clip_id: draft().id,
        source_url: draft().sourceUrl,
        candidate: { title: "Clerk", vacancies: 12 },
      },
    });
  });

  it("comes back from a waiting clip unchanged", () => {
    const first = toPayload(
      draft({ vacancies: "3", deadline_on: "2027-03-05", deadline_time: "17:00" }),
    );
    if (!first.ok) throw new Error("not valid");
    expect(toPayload(fromPayload(first.payload))).toEqual(first);
  });

  it.each([
    [{ title: "" }, "title"],
    [{ vacancies: "ten" }, "vacancies"],
    [{ deadline_time: "17:00" }, "deadline_on"],
    [{ deadline_on: "2027-02-30" }, "deadline_on"],
    [{ title: "t".repeat(301) }, "title"],
  ] as const)("names the field to fix for %j", (form, field) => {
    const result = toPayload(draft(form));
    expect(result.ok ? {} : result.errors).toHaveProperty(field);
  });

  it("clips web pages only", () => {
    expect(isWebAddress("https://jobs.example.test")).toBe(true);
    expect(isWebAddress("chrome://extensions")).toBe(false);
    expect(isWebAddress("file:///tmp/a.pdf")).toBe(false);
    expect(isWebAddress(undefined)).toBe(false);
  });
});
