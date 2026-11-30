import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDemoDatabase } from "./client";

let dir: string;
let url: string;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "jat-demo-client-"));
  url = `file:${join(dir, "demo.db")}`;
  const plain = createClient({ url });
  await plain.execute("CREATE TABLE note (id INTEGER PRIMARY KEY, body TEXT)");
  await plain.execute("INSERT INTO note (body) VALUES ('hello')");
  plain.close();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("openDemoDatabase", () => {
  it("reads a plain database with no key", async () => {
    const { client } = await openDemoDatabase(url);
    const rows = await client.execute("SELECT body FROM note");
    expect(rows.rows[0]?.[0]).toBe("hello");
    client.close();
  });

  it("makes the database itself refuse writes", async () => {
    const { client } = await openDemoDatabase(url);
    await expect(client.execute("INSERT INTO note (body) VALUES ('x')")).rejects.toThrow(
      /readonly|read-only|query_only/i,
    );
    await expect(client.execute("DROP TABLE note")).rejects.toThrow();
    const count = await client.execute("SELECT count(*) FROM note");
    expect(Number(count.rows[0]?.[0])).toBe(1);
    client.close();
  });
});
