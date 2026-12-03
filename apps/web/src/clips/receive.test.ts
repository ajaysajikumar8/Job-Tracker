import { createHash } from "node:crypto";
import { EXTENSION_ID, EXTENSION_PUBLIC_KEY } from "@jat/shared/extension";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acceptBacklogItems, listBacklog, rejectBacklogItems } from "../db/repositories/backlog";
import { createJob } from "../db/repositories/jobs";
import { createClipToken, revokeClipToken } from "../db/repositories/settings";
import { backlogItems, jobPostings, tasks } from "../db/schema";
import { seedLookups } from "../db/seed/seed";
import { createTestDb } from "../db/testing";
import { jobInputSchema } from "../db/validation";
import { clipPreflight, MAX_CLIP_BYTES, receiveClip } from "./receive";

const ORIGIN = `chrome-extension://${EXTENSION_ID}`;
const FIREFOX = "moz-extension://0f8fad5b-d9cb-469f-a165-70867728950e";
const payload = {
  clip_id: "3f2b6c1e-8d4a-4b7e-9a51-0c6d2e9f1a23",
  source_url: "https://jobs.example.test/post/12",
  candidate: {
    sector_type: "GOVERNMENT",
    organization: "Example Commission",
    title: "Clerk",
    deadline_on: "2027-03-15",
  },
};

let t: Awaited<ReturnType<typeof createTestDb>>;
let token: string;
beforeEach(async () => {
  t = await createTestDb();
  await seedLookups(t);
  await t.db.delete(tasks);
  token = await createClipToken(t.db);
});
afterEach(() => t.cleanup());

type Options = { origin?: string | null; bearer?: string | null; body?: BodyInit };

function request({
  origin = ORIGIN,
  bearer = token,
  body = JSON.stringify(payload),
}: Options = {}) {
  const headers = new Headers({ "content-type": "application/json" });
  if (origin) headers.set("origin", origin);
  if (bearer) headers.set("authorization", `Bearer ${bearer}`);
  return new Request("http://127.0.0.1:4817/api/clips", {
    method: "POST",
    headers,
    body,
    duplex: "half",
  } as RequestInit);
}
const send = async (options?: Options) => {
  const response = await receiveClip(t.db, request(options), 1_000);
  return { response, body: await response.json() };
};
const stored = () => t.db.select().from(backlogItems);

describe("who may send a clip", () => {
  it.each([
    ["no origin", { origin: null }, 403],
    ["a web page's origin", { origin: "https://evil.example.test" }, 403],
    ["another extension", { origin: `chrome-extension://${"a".repeat(32)}` }, 403],
    ["no token", { bearer: null }, 401],
    ["a wrong token", { bearer: "x".repeat(43) }, 401],
  ])("refuses %s and stores nothing", async (_name, options, status) => {
    const { response } = await send(options);
    expect(response.status).toBe(status);
    expect(await stored()).toHaveLength(0);
  });

  it("refuses a revoked token", async () => {
    await revokeClipToken(t.db);
    expect((await send()).response.status).toBe(401);
  });

  // The extension's connection test relies on this order: an empty clip tells the code apart.
  it("checks the origin, then the token, then the clip", async () => {
    const empty = { body: "{}" };
    const elsewhere = { ...empty, origin: "https://evil.example.test", bearer: "wrong" };
    expect((await send(elsewhere)).response.status).toBe(403);
    expect((await send({ ...empty, bearer: "wrong" })).response.status).toBe(401);
    const paired = await send(empty);
    expect(paired.response.status).toBe(422);
    expect(paired.body.status).toBe("invalid");
    expect(await stored()).toHaveLength(0);
  });

  it("accepts Firefox's per-install origin, with the token", async () => {
    expect((await send({ origin: FIREFOX })).response.status).toBe(200);
    expect((await send({ origin: FIREFOX, bearer: null })).response.status).toBe(401);
  });

  it("names only the extension in CORS headers, never everyone", async () => {
    expect((await send()).response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const refused = await send({ origin: "https://evil.example.test" });
    expect(refused.response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers the preflight for the extension only", () => {
    const preflight = (origin: string) =>
      clipPreflight(
        new Request("http://127.0.0.1:4817/api/clips", { method: "OPTIONS", headers: { origin } }),
      );
    const allowed = preflight(ORIGIN);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(allowed.headers.get("access-control-allow-headers")).toBe("authorization, content-type");
    const refused = preflight("https://evil.example.test");
    expect(refused.status).toBe(403);
    expect(refused.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("allows the id that the shared public key gives", () => {
    const hex = createHash("sha256")
      .update(Buffer.from(EXTENSION_PUBLIC_KEY, "base64"))
      .digest("hex")
      .slice(0, 32);
    const id = [...hex].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join("");
    expect(EXTENSION_ID).toBe(id);
  });
});

describe("what a clip may hold", () => {
  it("is cut off past the size limit, even when no length is declared", async () => {
    const chunk = new Uint8Array(64 * 1024).fill(32);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.length;
        if (sent > MAX_CLIP_BYTES * 4) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const { response } = await send({ body });
    expect(response.status).toBe(413);
    expect(sent).toBeLessThan(MAX_CLIP_BYTES * 2);
  });

  it("must be JSON", async () => {
    const { response, body } = await send({ body: "{nope" });
    expect(response.status).toBe(422);
    expect(body.status).toBe("invalid");
  });

  it("names the field that is wrong", async () => {
    const { response, body } = await send({
      body: JSON.stringify({ ...payload, candidate: { title: "Clerk", deadline_on: "soon" } }),
    });
    expect(response.status).toBe(422);
    expect(body).toMatchObject({ status: "invalid", field: "candidate.deadline_on" });
    expect(await stored()).toHaveLength(0);
  });

  it("must be a web page with a title or an organisation", async () => {
    for (const bad of [
      { ...payload, source_url: "file:///etc/passwd" },
      { ...payload, candidate: {} },
    ]) {
      expect((await send({ body: JSON.stringify(bad) })).response.status).toBe(422);
    }
    expect(await stored()).toHaveLength(0);
  });
});

describe("what happens to a clip", () => {
  it("lands in the Backlog once, however often it is resent, before and after Accept", async () => {
    const first = await send();
    expect(first.response.status).toBe(200);
    const [item] = await listBacklog(t.db);
    expect(first.body).toEqual({ status: "created", href: `/backlog/${item?.id}` });
    expect((await send()).body).toMatchObject({ status: "unchanged", target: "backlog" });
    expect(await stored()).toHaveLength(1);

    await acceptBacklogItems(t.db, [item?.id as string]);
    const [job] = await t.db.select().from(jobPostings);
    expect((await send()).body).toEqual({
      status: "unchanged",
      target: "posting",
      href: `/jobs/${job?.id}`,
    });
    expect(await stored()).toHaveLength(0);
    expect(await t.db.select().from(jobPostings)).toHaveLength(1);
  });

  it("brings back a job the user rejected", async () => {
    await send();
    const [item] = await listBacklog(t.db);
    await rejectBacklogItems(t.db, [item?.id as string]);
    expect((await send()).body).toEqual({ status: "restored", href: `/backlog/${item?.id}` });
    expect(await listBacklog(t.db)).toHaveLength(1);
  });

  it("leaves a job entered by hand alone and says so", async () => {
    const { jobId } = await createJob(
      t.db,
      jobInputSchema.parse({ ...payload.candidate, source_url: payload.source_url }),
    );
    expect((await send()).body).toEqual({
      status: "ignored",
      reason: "already_tracked",
      href: `/jobs/${jobId}`,
    });
  });
});
