import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { restoreDir, UPLOAD_NAME } from "./restore";
import { handleUpload, saveUpload, UploadTooLargeError } from "./upload";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jat-upload-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const streamOf = (...chunks: number[][]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      controller.close();
    },
  });
const stored = () => (existsSync(restoreDir(dir)) ? readdirSync(restoreDir(dir)) : []);
const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request("http://127.0.0.1/api/restore/upload", {
    method: "POST",
    body,
    headers,
    duplex: "half",
  } as RequestInit);

describe("saveUpload", () => {
  it("streams the bytes to data/restore under a name this app made up", async () => {
    const saved = await saveUpload(dir, streamOf([1, 2, 3], [4, 5]));
    expect(saved.size).toBe(5);
    expect(UPLOAD_NAME.test(saved.name)).toBe(true);
    expect([...readFileSync(join(restoreDir(dir), saved.name))]).toEqual([1, 2, 3, 4, 5]);
  });

  it("stops at the limit and leaves no partial file", async () => {
    await expect(saveUpload(dir, streamOf([1, 2, 3], [4, 5, 6]), 4)).rejects.toBeInstanceOf(
      UploadTooLargeError,
    );
    expect(stored()).toEqual([]);
  });

  it("accepts exactly the limit", async () => {
    expect((await saveUpload(dir, streamOf([1, 2, 3, 4]), 4)).size).toBe(4);
  });

  it("refuses an empty upload and a missing body", async () => {
    await expect(saveUpload(dir, streamOf())).rejects.toThrow(/No file/);
    await expect(saveUpload(dir, null)).rejects.toThrow(/No file/);
    expect(stored()).toEqual([]);
  });

  it("gives two uploads two names", async () => {
    const a = await saveUpload(dir, streamOf([1]));
    const b = await saveUpload(dir, streamOf([2]));
    expect(a.name).not.toBe(b.name);
  });
});

describe("handleUpload", () => {
  it("saves the body and answers with the upload's name", async () => {
    const response = await handleUpload(
      dir,
      post(new Uint8Array([7, 8, 9]), { "sec-fetch-site": "same-origin" }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { upload: string; size: number };
    expect(body.size).toBe(3);
    expect(stored()).toEqual([body.upload]);
  });

  it("refuses another site's page, before reading anything", async () => {
    const response = await handleUpload(
      dir,
      post(new Uint8Array([1]), { "sec-fetch-site": "cross-site" }),
    );
    expect(response.status).toBe(403);
    expect(stored()).toEqual([]);
  });

  it("refuses a file that declares more than the limit, without writing a byte", async () => {
    const response = await handleUpload(
      dir,
      post(new Uint8Array(10), { "content-length": "10" }),
      4,
    );
    expect(response.status).toBe(413);
    expect(((await response.json()) as { error: string }).error).toMatch(/larger than/);
    expect(stored()).toEqual([]);
  });

  it("cuts off a file that is bigger than it said", async () => {
    const response = await handleUpload(
      dir,
      post(new Uint8Array(10), { "content-length": "2" }),
      4,
    );
    expect(response.status).toBe(413);
    expect(stored()).toEqual([]);
  });

  it("answers 400 when nothing was sent", async () => {
    expect((await handleUpload(dir, post(null))).status).toBe(400);
    expect((await handleUpload(dir, post(new Uint8Array(0)))).status).toBe(400);
  });

  it("answers 500, saying nothing about the cause, when the file cannot be written", async () => {
    // A file where the folder should be makes the write fail.
    rmSync(dir, { recursive: true, force: true });
    const { writeFileSync } = await import("node:fs");
    writeFileSync(dir, "not a folder");
    const response = await handleUpload(dir, post(new Uint8Array([1])));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "The file could not be saved." });
    rmSync(dir, { force: true });
  });
});
