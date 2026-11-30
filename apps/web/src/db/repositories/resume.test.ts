import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeDocx } from "../../resume/fixtures";
import { RESUME_MIME } from "../../resume/inspect";
import { handlers } from "../../worker/handlers";
import { files, tasks } from "../schema";
import { createTestDb } from "../testing";
import { getProfile } from "./profile";
import { getResumeInfo, removeResume, saveResume, setResumeText } from "./resume";
import { claimNext, fail } from "./tasks";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const docx = (text: string) => ({ mime: RESUME_MIME.docx, content: makeDocx(text) });
const runExtraction = async (fileId: string) => {
  const handler = handlers.extract_resume_text;
  if (!handler) throw new Error("missing handler");
  await handler.execute(
    { fileId },
    {
      db: t.db,
      signal: new AbortController().signal,
      taskId: "test-task",
      requestRestart: () => {},
    },
  );
};
const currentFileId = async () => (await getResumeInfo(t.db))?.id ?? "";

describe("resume storage", () => {
  it("stores the file, creates the profile row and queues one extraction task", async () => {
    await saveResume(t.db, docx("one"));
    expect(await t.db.select().from(files)).toHaveLength(1);
    const queued = await t.db.select().from(tasks).where(eq(tasks.type, "extract_resume_text"));
    expect(queued).toHaveLength(1);
    expect((await getProfile(t.db))?.resumeFileId).toBe(await currentFileId());
  });

  it("replacing the resume removes the old file and clears the old text", async () => {
    await saveResume(t.db, docx("one"));
    await runExtraction(await currentFileId());
    await saveResume(t.db, docx("two"));
    expect(await t.db.select().from(files)).toHaveLength(1);
    expect((await getProfile(t.db))?.resumeCorpusText).toBeNull();
  });

  it("removing the resume deletes the file and the text", async () => {
    await saveResume(t.db, docx("one"));
    await removeResume(t.db);
    expect(await t.db.select().from(files)).toHaveLength(0);
    expect((await getProfile(t.db))?.resumeFileId).toBeNull();
  });
});

describe("getResumeInfo", () => {
  it("flags a resume whose extraction task failed", async () => {
    await saveResume(t.db, docx("one"));
    expect((await getResumeInfo(t.db))?.extractionFailed).toBe(false);
    const task = await claimNext(t.db);
    if (!task) throw new Error("expected a task");
    await fail(t.db, task, "Unknown task type");
    expect((await getResumeInfo(t.db))?.extractionFailed).toBe(true);
    await saveResume(t.db, docx("two"));
    expect((await getResumeInfo(t.db))?.extractionFailed).toBe(false);
  });
});

describe("extract_resume_text", () => {
  it("stores the extracted text on the profile", async () => {
    await saveResume(t.db, docx("Python and SQL"));
    await runExtraction(await currentFileId());
    expect((await getProfile(t.db))?.resumeCorpusText).toBe("Python and SQL");
  });

  it("stores empty text for an unreadable file instead of failing the task", async () => {
    await saveResume(t.db, {
      mime: RESUME_MIME.pdf,
      content: Buffer.from("%PDF-1.4 broken"),
    });
    await runExtraction(await currentFileId());
    expect((await getProfile(t.db))?.resumeCorpusText).toBe("");
  });

  it("a stale task cannot overwrite the text of a newer resume", async () => {
    await saveResume(t.db, docx("old"));
    const oldId = await currentFileId();
    await saveResume(t.db, docx("new"));
    expect(await setResumeText(t.db, oldId, "stale")).toBe(false);
    expect((await getProfile(t.db))?.resumeCorpusText).toBeNull();
  });

  it("ignores a file that no longer exists", async () => {
    await expect(runExtraction("missing")).resolves.toBeUndefined();
  });
});
