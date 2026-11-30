import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { AiConfig } from "../db/repositories/ai-config";
import { type CheckResult, type ProviderReport, testAiConnection } from "./connection-test";
import { createProviders } from "./openai-provider";

// Test connection end to end: the real SDK adapter and the real checks, against two local HTTP
// servers that stand in for your own provider ("cloud") and for Ollama ("local").

type Reply = { status: number; json?: unknown; hang?: boolean };
type Handler = (path: string, body: Record<string, unknown>) => Reply;
type Fake = {
  server: Server;
  base: string;
  handler: Handler;
  seen: string[];
  open: Set<() => void>;
};

const chat = (content = '{"ok":true}'): Reply => ({
  status: 200,
  json: {
    id: "1",
    object: "chat.completion",
    model: "m",
    created: 1,
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
  },
});
const vectors = (size: number): Reply => ({
  status: 200,
  json: {
    object: "list",
    model: "m",
    usage: { prompt_tokens: 1, total_tokens: 1 },
    data: [{ object: "embedding", index: 0, embedding: Array.from({ length: size }, () => 0.5) }],
  },
});
const error = (status: number): Reply => ({ status, json: { error: { message: "nope" } } });
const hang: Reply = { status: 200, hang: true };

/** A server that answers chat and embeddings correctly unless a test says otherwise. */
const healthy: Handler = (path) => (path.endsWith("/embeddings") ? vectors(768) : chat());

async function start(): Promise<Fake> {
  const fake = { handler: healthy, seen: [] as string[], open: new Set<() => void>() } as Fake;
  fake.server = createServer((req: IncomingMessage, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const path = req.url ?? "";
      fake.seen.push(path);
      const reply = fake.handler(path, raw ? JSON.parse(raw) : {});
      if (reply.hang) {
        const release = () => res.destroy();
        fake.open.add(release);
        return;
      }
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(JSON.stringify(reply.json));
    });
  });
  await new Promise<void>((resolve) => fake.server.listen(0, "127.0.0.1", resolve));
  fake.base = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}/v1`;
  return fake;
}
const stop = (fake: Fake) =>
  new Promise<void>((resolve) => {
    for (const release of fake.open) release();
    fake.server.close(() => resolve());
  });

let cloud: Fake;
let local: Fake;
beforeAll(async () => {
  [cloud, local] = await Promise.all([start(), start()]);
});
afterAll(() => Promise.all([stop(cloud), stop(local)]));
afterEach(() => {
  for (const fake of [cloud, local]) {
    fake.handler = healthy;
    fake.seen = [];
  }
});

const SHORT = { chatMs: 300, embedMs: 300 };
const config = (patch: Partial<AiConfig> = {}): AiConfig => ({
  mode: "byok",
  ollamaBaseUrl: local.base,
  embeddingModel: "embed-x",
  extractionModel: "local-x",
  byokBaseUrl: cloud.base,
  byokModel: "cloud-x",
  byokApiKey: "sk-SECRET-KEY",
  allowCloudPii: false,
  textProvider: "byok",
  ...patch,
});
const run = (patch: Partial<AiConfig> = {}) => {
  const cfg = config(patch);
  return testAiConnection(cfg, createProviders(cfg, SHORT));
};
const only = async (patch: Partial<AiConfig> = {}) => {
  const [report] = await run(patch);
  if (!report || "setup" in report) throw new Error("expected a tested provider");
  return report;
};
const problem = (result: CheckResult | undefined) => (result && !result.ok ? result.problem : "");

describe("mode ollama", () => {
  it("tests Ollama only and never touches your own provider", async () => {
    const reports = await run({ mode: "ollama" });
    expect(reports.map((r) => r.provider)).toEqual(["ollama"]);
    expect(reports[0]).toMatchObject({ chat: { ok: true }, embeddings: { ok: true } });
    expect(cloud.seen).toEqual([]);
    expect(local.seen.sort()).toEqual(["/v1/chat/completions", "/v1/embeddings"]);
  });

  it("explains a model Ollama does not have, for each of the two models", async () => {
    local.handler = (path) => (path.endsWith("/embeddings") ? error(404) : chat());
    const report = await only({ mode: "ollama" });
    expect(report.chat.ok).toBe(true);
    expect(problem(report.embeddings)).toBe('It does not have a model called "embed-x".');
  });

  it("says it cannot connect when Ollama is not running", async () => {
    const report = await only({ mode: "ollama", ollamaBaseUrl: "http://127.0.0.1:9/v1" });
    expect(problem(report.chat)).toMatch(/Could not connect/);
    expect(problem(report.embeddings)).toMatch(/Could not connect/);
  });

  it("does nothing when AI is off", async () => {
    expect(await run({ mode: "none" })).toEqual([]);
    expect(cloud.seen.length + local.seen.length).toBe(0);
  });
});

describe("mode byok: the happy path", () => {
  it("tests your provider only, with its own models and key, and never Ollama", async () => {
    const reports = await run();
    expect(reports.map((r) => r.provider)).toEqual(["byok"]);
    expect(reports[0]).toMatchObject({ chat: { ok: true }, embeddings: { ok: true } });
    expect(local.seen).toEqual([]);
    expect(cloud.seen.sort()).toEqual(["/v1/chat/completions", "/v1/embeddings"]);
    expect(reports[0]).not.toHaveProperty("ollamaMatching");
  });

  it("with Ollama chosen to read first, also asks Ollama one chat question and no embedding", async () => {
    const report = await only({ textProvider: "ollama" });
    expect(report.ollamaReading).toMatchObject({ ok: true });
    expect(local.seen).toEqual(["/v1/chat/completions"]);
    expect(cloud.seen.sort()).toEqual(["/v1/chat/completions", "/v1/embeddings"]);
  });

  it("explains why Ollama cannot read, when it is chosen first and is not running", async () => {
    const report = await only({ textProvider: "ollama", ollamaBaseUrl: "http://127.0.0.1:9/v1" });
    expect(problem(report.ollamaReading)).toMatch(/Could not connect/);
    expect(report.chat.ok).toBe(true);
  });

  it("asks your provider for 768 values, so models that default higher still pass", async () => {
    let asked: unknown;
    cloud.handler = (path, body) => {
      if (path.endsWith("/embeddings")) asked = body.dimensions;
      return healthy(path, body);
    };
    await run();
    expect(asked).toBe(768);
  });
});

describe("mode byok: failures of your own provider", () => {
  const cases: [string, Reply, RegExp][] = [
    ["a rejected key (401)", error(401), /key was rejected/],
    ["a forbidden key (403)", error(403), /key was rejected/],
    ["a rate limit (429)", error(429), /limiting requests/],
    ["a server error (500)", error(500), /server error or is overloaded/],
    ["an overloaded provider (503)", error(503), /server error or is overloaded/],
    ["a request timeout (408)", error(408), /No answer in time/],
    ["a request it refuses (400)", error(400), /refused the request/],
  ];
  for (const [name, reply, expected] of cases) {
    it(`says what happened on ${name}, for chat`, async () => {
      cloud.handler = (path) => (path.endsWith("/embeddings") ? vectors(768) : reply);
      const report = await only();
      expect(problem(report.chat)).toMatch(expected);
      expect(report.embeddings.ok).toBe(true); // the two checks are independent
    });
  }

  it("calls a model the provider does not have a missing model for chat too", async () => {
    cloud.handler = (path) => (path.endsWith("/embeddings") ? vectors(768) : error(404));
    expect(problem((await only()).chat)).toBe('It does not have a model called "cloud-x".');
  });

  it("gives up on a provider that never answers, instead of waiting forever", async () => {
    cloud.handler = () => hang;
    const started = Date.now();
    const report = await only();
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(problem(report.chat)).toMatch(/No answer in time|Could not connect/);
    expect(problem(report.embeddings)).toMatch(/No answer in time|Could not connect/);
  });

  it("says it cannot connect when the address is wrong", async () => {
    const report = await only({ byokBaseUrl: "http://127.0.0.1:9/v1" });
    expect(problem(report.chat)).toMatch(/Could not connect/);
  });

  it("reports an empty chat reply as unusable", async () => {
    cloud.handler = (path) => (path.endsWith("/embeddings") ? vectors(768) : chat("   "));
    expect(problem((await only()).chat)).toMatch(/not in a usable form/);
  });
});

describe("mode byok: the embedding model", () => {
  const noModel: Handler = (path) => (path.endsWith("/embeddings") ? error(404) : chat());

  it("is done by Ollama when your provider lacks the model and Ollama has it", async () => {
    cloud.handler = noModel;
    const report = await only();
    expect(report.embeddings).toMatchObject({ ok: false, kind: "model_not_found" });
    expect(report.ollamaMatching).toMatchObject({ ok: true });
    expect(local.seen).toEqual(["/v1/embeddings"]); // one small request, and no chat
  });

  it("is a problem with Ollama's reason when Ollama is not running", async () => {
    cloud.handler = noModel;
    const report = await only({ ollamaBaseUrl: "http://127.0.0.1:9/v1" });
    expect(report.ollamaMatching).toMatchObject({ ok: false, kind: "transient" });
    expect(problem(report.ollamaMatching)).toMatch(/Could not connect/);
  });

  it("is a problem with Ollama's reason when Ollama does not have the model either", async () => {
    cloud.handler = noModel;
    local.handler = (path) => (path.endsWith("/embeddings") ? error(404) : chat());
    const report = await only();
    expect(report.ollamaMatching).toMatchObject({ ok: false, kind: "model_not_found" });
    expect(problem(report.ollamaMatching)).toBe('It does not have a model called "embed-x".');
  });

  it("is a problem with Ollama's reason when Ollama answers with the wrong size", async () => {
    cloud.handler = noModel;
    local.handler = (path) => (path.endsWith("/embeddings") ? vectors(1024) : chat());
    const report = await only();
    expect(problem(report.ollamaMatching)).toMatch(/returns 1024 values/);
  });

  it("asks Ollama only when the provider lacks the model, not for any other failure", async () => {
    for (const reply of [error(500), error(429), error(401), error(400), vectors(768)]) {
      local.seen = [];
      cloud.handler = (path) => (path.endsWith("/embeddings") ? reply : chat());
      const report = await only();
      expect(report).not.toHaveProperty("ollamaMatching");
      expect(local.seen).toEqual([]);
    }
  });

  it("names the size it got when the provider returns the wrong number of values", async () => {
    cloud.handler = (path) => (path.endsWith("/embeddings") ? vectors(1024) : chat());
    const report = await only();
    expect(problem(report.embeddings)).toBe(
      '"embed-x" returns 1024 values per text. This app needs exactly 768: pick another embedding model.',
    );
    expect(report).not.toHaveProperty("ollamaMatching");
  });

  it("points at the size setting when the provider refuses the embedding request", async () => {
    cloud.handler = (path) => (path.endsWith("/embeddings") ? error(400) : chat());
    const report = await only();
    expect(problem(report.embeddings)).toMatch(/size setting this app sends/);
    expect(problem(report.chat)).toBe("");
  });
});

describe("mode byok: not set up", () => {
  const setup = async (patch: Partial<AiConfig>) => (await run(patch))[0] as ProviderReport;

  it("says exactly what is missing and calls nothing", async () => {
    expect(await setup({ byokBaseUrl: undefined })).toEqual({
      provider: "byok",
      setup: "Set an address first.",
    });
    expect(await setup({ byokModel: undefined })).toEqual({
      provider: "byok",
      setup: "Set a model first.",
    });
    expect(await setup({ byokApiKey: undefined })).toEqual({
      provider: "byok",
      setup: "Set a key first.",
    });
    expect(
      await setup({ byokBaseUrl: undefined, byokModel: undefined, byokApiKey: undefined }),
    ).toEqual({ provider: "byok", setup: "Set an address, a model, a key first." });
    expect(cloud.seen.length + local.seen.length).toBe(0);
  });
});

describe("what a report may contain", () => {
  it("never holds the key, an address or provider text, whatever fails", async () => {
    cloud.handler = () => ({
      status: 500,
      json: { error: { message: `leak ${cloud.base} sk-SECRET-KEY` } },
    });
    const text = JSON.stringify(await run());
    expect(text).not.toContain("sk-SECRET-KEY");
    expect(text).not.toContain("127.0.0.1");
    expect(text).not.toContain("leak");
  });
});
