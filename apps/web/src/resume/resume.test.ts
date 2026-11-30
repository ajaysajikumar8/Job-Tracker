import { describe, expect, it } from "vitest";
import { extractResumeText } from "./extract";
import { makeDocx, makePdf, makeZip } from "./fixtures";
import { inspectResume, MAX_RESUME_BYTES, RESUME_MIME } from "./inspect";

describe("inspectResume", () => {
  it("accepts a PDF and a DOCX by their bytes", () => {
    expect(inspectResume(makePdf("Hello"))).toMatchObject({ ok: true, kind: "pdf" });
    expect(inspectResume(makeDocx("Hello"))).toMatchObject({ ok: true, kind: "docx" });
  });

  it("accepts a matching client MIME type and an empty one", () => {
    expect(inspectResume(makePdf("x"), RESUME_MIME.pdf).ok).toBe(true);
    expect(inspectResume(makePdf("x"), undefined).ok).toBe(true);
  });

  it("rejects a client MIME type that disagrees with the bytes", () => {
    const result = inspectResume(makePdf("x"), RESUME_MIME.docx);
    expect(result).toEqual({ ok: false, error: "The file type does not match its contents." });
  });

  it("rejects empty, tiny, oversized and unrelated files", () => {
    expect(inspectResume(Buffer.alloc(0)).ok).toBe(false);
    expect(inspectResume(Buffer.from("PK")).ok).toBe(false);
    expect(inspectResume(Buffer.from("plain text pretending to be a resume")).ok).toBe(false);
    const big = Buffer.concat([Buffer.from("%PDF-1.4"), Buffer.alloc(MAX_RESUME_BYTES)]);
    expect(inspectResume(big)).toEqual({ ok: false, error: "The file is larger than 10 MB." });
  });

  it("rejects a zip that is not a Word document (a renamed spreadsheet)", () => {
    const xlsx = makeZip([{ name: "xl/workbook.xml", data: "<workbook/>" }]);
    expect(inspectResume(xlsx).ok).toBe(false);
  });

  it("rejects a Word document that declares a huge unpacked size", () => {
    const bomb = makeZip([
      { name: "word/document.xml", data: "<w/>", declaredSize: 60 * 1024 * 1024 },
    ]);
    expect(inspectResume(bomb).ok).toBe(false);
  });

  it("rejects a truncated zip", () => {
    expect(inspectResume(makeDocx("x").subarray(0, 60)).ok).toBe(false);
  });
});

describe("extractResumeText", () => {
  it("reads text from a DOCX and a PDF", async () => {
    expect(await extractResumeText(makeDocx("Backend engineer"), RESUME_MIME.docx)).toBe(
      "Backend engineer",
    );
    expect(await extractResumeText(makePdf("Backend engineer"), RESUME_MIME.pdf)).toContain(
      "Backend engineer",
    );
  });

  it("throws on a damaged file", async () => {
    await expect(
      extractResumeText(Buffer.from("%PDF-1.4 not really"), RESUME_MIME.pdf),
    ).rejects.toThrow();
    await expect(
      extractResumeText(Buffer.from("PK\u0003\u0004junk"), RESUME_MIME.docx),
    ).rejects.toThrow();
  });
});
