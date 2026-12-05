import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import OpenAI from "openai";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AiConfig } from "../db/repositories/ai-config";
import { AIClient } from "./client";
import { ProviderError } from "./errors";
import { classify, createProviders } from "./openai-provider";

// The adapter is tested against a real HTTP server that speaks the OpenAI wire format, so the SDK,
// the error mapping and the request shape are all exercised, not mocked.

type Seen = {
  path: string;
  auth: string | undefined;
  headers: IncomingMessage["headers"];
  body: Record<string, unknown>;
};
let server: Server;
let base: string;
let seen: Seen[] = [];
let respond: (
  req: IncomingMessage,
  body: Record<string, unknown>,
) => { status: number; json?: unknown; text?: string; type?: string };

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({
        path: req.url ?? "",
        auth: req.headers.authorization,
        headers: req.headers,
        body,
      });
      const { status, json, text, type } = respond(req, body);
      res.writeHead(status, { "content-type": type ?? "application/json" });
      res.end(text ?? JSON.stringify(json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const config = (patch: Partial<AiConfig> = {}): AiConfig => ({
  mode: "byok",
  ollamaBaseUrl: base,
  embeddingModel: "embed-x",
  extractionModel: "local-x",
  byokBaseUrl: base,
  byokModel: "cloud-x",
  byokApiKey: "sk-TEST-KEY",
  allowCloudPii: false,
  textProvider: "byok",
  ...patch,
});
const chatReply = (content: string) => ({
  status: 200,
  json: {
    id: "1",
    object: "chat.completion",
    model: "m",
    created: 1,
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
  },
});
const failure = (status: number, message = "nope") => ({ status, json: { error: { message } } });
const failWith = async (status: number, message?: string) => {
  respond = () => failure(status, message);
  const providers = createProviders(config());
  return providers.ollama.chat({ model: "m", system: "s", user: "u" }).catch((e) => e);
};

describe("the OpenAI-compatible provider", () => {
  it("sends a JSON-mode chat request and returns the reply text", async () => {
    seen = [];
    respond = () => chatReply('{"skills":["Go"]}');
    const text = await createProviders(config()).ollama.chat({
      model: "local-x",
      system: "sys",
      user: "usr",
    });
    expect(text).toBe('{"skills":["Go"]}');
    expect(seen[0]).toMatchObject({
      path: "/v1/chat/completions",
      body: {
        model: "local-x",
        temperature: 0,
        max_tokens: 400,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "sys" },
          { role: "user", content: "usr" },
        ],
      },
    });
  });

  it("returns an empty reply as empty text, for the schema check to refuse", async () => {
    respond = () => ({
      status: 200,
      json: { id: "1", object: "chat.completion", model: "m", created: 1, choices: [] },
    });
    expect(
      await createProviders(config()).ollama.chat({ model: "m", system: "s", user: "u" }),
    ).toBe("");
  });

  it("sends embeddings in order, however the server orders them", async () => {
    seen = [];
    respond = () => ({
      status: 200,
      json: {
        object: "list",
        model: "m",
        usage: { prompt_tokens: 1, total_tokens: 1 },
        data: [
          { object: "embedding", index: 1, embedding: [2] },
          { object: "embedding", index: 0, embedding: [1] },
        ],
      },
    });
    const vectors = await createProviders(config()).ollama.embed({
      model: "embed-x",
      input: ["a", "b"],
    });
    expect(vectors).toEqual([[1], [2]]);
    expect(seen[0]).toMatchObject({
      path: "/v1/embeddings",
      body: { model: "embed-x", input: ["a", "b"] },
    });
  });

  it("asks the cloud provider for 768-value vectors, and Ollama for nothing extra", async () => {
    seen = [];
    respond = () => ({
      status: 200,
      json: {
        object: "list",
        model: "m",
        usage: { prompt_tokens: 1, total_tokens: 1 },
        data: [{ object: "embedding", index: 0, embedding: [1] }],
      },
    });
    const providers = createProviders(config());
    await providers.ollama.embed({ model: "embed-x", input: ["a"] });
    await providers.byok.embed({ model: "embed-x", input: ["a"] });
    expect(seen[0]?.body).not.toHaveProperty("dimensions");
    expect(seen[1]?.body).toMatchObject({ dimensions: 768 });
  });

  it("sends the cloud key to the cloud provider only", async () => {
    seen = [];
    respond = () => chatReply("{}");
    const providers = createProviders(config());
    await providers.ollama.chat({ model: "m", system: "s", user: "u" });
    await providers.byok.chat({ model: "m", system: "s", user: "u" });
    expect(seen[0]?.auth).toBe("Bearer ollama");
    expect(seen[1]?.auth).toBe("Bearer sk-TEST-KEY");
  });

  it("has an inert cloud provider when none is set up", async () => {
    const providers = createProviders(config({ byokApiKey: undefined }));
    await expect(
      providers.byok.chat({ model: "m", system: "s", user: "u" }),
    ).rejects.toBeInstanceOf(ProviderError);
    await expect(providers.byok.embed({ model: "m", input: ["a"] })).rejects.toBeInstanceOf(
      ProviderError,
    );
  });

  it("maps HTTP failures to the routing rules, and never exposes the provider's message", async () => {
    const expected: [number, string][] = [
      [400, "bad_request"],
      [422, "bad_request"],
      [401, "auth"],
      [403, "auth"],
      [404, "model_not_found"],
      [408, "transient"],
      [429, "transient"],
      [500, "transient"],
      [503, "transient"],
    ];
    for (const [status, kind] of expected) {
      const error = await failWith(status, "secret detail http://internal.example sk-LEAK");
      expect(error).toBeInstanceOf(ProviderError);
      expect(error.kind, String(status)).toBe(kind);
      expect(error.message).toBe(kind);
    }
  });

  it("treats a server that is not running as transient, so the task stays queued", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const providers = createProviders(config({ ollamaBaseUrl: `http://127.0.0.1:${port}/v1` }));
    const error = await providers.ollama
      .chat({ model: "m", system: "s", user: "u" })
      .catch((e) => e);
    expect(error).toMatchObject({ kind: "transient" });
  });

  it("does not retry inside the SDK: the client owns the retry rules", async () => {
    seen = [];
    await failWith(500);
    expect(seen).toHaveLength(1);
  });
});

describe("an address that does not answer as an API", () => {
  const PAGE = "<html>Sign in to the Wi-Fi</html>";
  it.each([
    ["a web page", PAGE, "text/html"],
    ["a web page labelled JSON", PAGE, "application/json"],
    ["other JSON", '{"ok":true}', "application/json"],
    ["null", "null", "application/json"],
    ["an empty body", "", "application/json"],
    ["a list that is not one", '{"data":"x","choices":"x"}', "application/json"],
    ["a list with a hole", '{"data":[null]}', "application/json"],
    ["an item with no vector", '{"data":[{}]}', "application/json"],
    ["a vector cut short", '{"data":[{"embedding":"abc"}]}', "application/json"],
  ])("treats %s as a provider that is not there, for both calls", async (_label, text, type) => {
    respond = () => ({ status: 200, text, type });
    const provider = createProviders(config()).ollama;
    const expected = { name: "ProviderError", kind: "transient", cause: "not_an_api" };
    await expect(provider.chat({ model: "m", system: "s", user: "u" })).rejects.toMatchObject(
      expected,
    );
    await expect(provider.embed({ model: "m", input: ["x"] })).rejects.toMatchObject(expected);
  });

  it("returns a reply with no text as empty, for the schema check to refuse", async () => {
    respond = () => ({ status: 200, json: { choices: [{ message: { content: { a: 1 } } }] } });
    const provider = createProviders(config()).ollama;
    expect(await provider.chat({ model: "m", system: "s", user: "u" })).toBe("");
  });

  it("still reads vectors sent in the compact (base64) form", async () => {
    const embedding = Buffer.from(new Float32Array([0.5, -2]).buffer).toString("base64");
    respond = () => ({ status: 200, json: { data: [{ index: 0, embedding }] } });
    const provider = createProviders(config()).byok;
    expect(await provider.embed({ model: "m", input: ["x"] })).toEqual([[0.5, -2]]);
  });
});

describe("variables in the shell", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("are not sent to any provider, and are left as they were", async () => {
    vi.stubEnv("OPENAI_ORG_ID", "org-from-shell");
    vi.stubEnv("OPENAI_PROJECT_ID", "project-from-shell");
    vi.stubEnv("OPENAI_ADMIN_KEY", "admin-from-shell");
    vi.stubEnv("OPENAI_CUSTOM_HEADERS", "x-from-shell: secret");
    respond = () => chatReply("{}");
    seen = [];
    const providers = createProviders(config());
    await providers.ollama.chat({ model: "m", system: "s", user: "u" });
    await providers.byok.chat({ model: "m", system: "s", user: "u" });
    expect(seen.map((s) => s.auth)).toEqual(["Bearer ollama", "Bearer sk-TEST-KEY"]);
    expect(JSON.stringify(seen.map((s) => s.headers))).not.toContain("from-shell");
    expect(seen.flatMap((s) => Object.keys(s.headers))).not.toContain("x-from-shell");
    expect(process.env.OPENAI_CUSTOM_HEADERS).toBe("x-from-shell: secret");
  });
});

describe("classify", () => {
  it("leaves things that are not provider failures alone", () => {
    expect(classify(new TypeError("bug"))).toBeUndefined();
    expect(classify(new OpenAI.APIUserAbortError())).toBeUndefined();
  });

  it("calls a timeout transient, and says why for each kind of temporary failure", () => {
    expect(classify(new OpenAI.APIConnectionTimeoutError())).toMatchObject({
      kind: "transient",
      cause: "timeout",
    });
    expect(classify(new OpenAI.APIConnectionError({ message: "refused" }))).toMatchObject({
      kind: "transient",
      cause: "unreachable",
    });
    const status = (code: number) => classify(new OpenAI.APIError(code, undefined, "x", undefined));
    expect(status(429)).toMatchObject({ kind: "transient", cause: "rate_limited" });
    expect(status(503)).toMatchObject({ kind: "transient", cause: "overloaded" });
    expect(status(408)).toMatchObject({ kind: "transient", cause: "timeout" });
  });

  it("calls an error with no status a bad request", () => {
    expect(classify(new OpenAI.APIError(undefined, undefined, "x", undefined))).toMatchObject({
      kind: "bad_request",
    });
  });
});

describe("end to end through the client", () => {
  it("uses the other provider when one answers with a web page", async () => {
    const cloud = createServer((_, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(chatReply('{"skills":["Rust"]}').json));
    });
    await new Promise<void>((resolve) => cloud.listen(0, "127.0.0.1", resolve));
    try {
      respond = () => ({ status: 200, text: "<html></html>", type: "text/html" });
      const cfg = config({
        textProvider: "ollama",
        byokBaseUrl: `http://127.0.0.1:${(cloud.address() as AddressInfo).port}/v1`,
      });
      const client = new AIClient({
        config: cfg,
        providers: createProviders(cfg),
        sleep: async () => {},
      });
      const { z } = await import("zod");
      const result = await client.generate("skillExtraction", {
        system: "s",
        user: "u",
        schema: z.object({ skills: z.array(z.string()) }),
        promptVersion: "v1",
      });
      expect(result).toMatchObject({ provider: "byok", value: { skills: ["Rust"] } });
    } finally {
      await new Promise<void>((resolve) => cloud.close(() => resolve()));
    }
  });

  it("runs a task against the server and falls back when the first provider is rejected", async () => {
    const cloud = createServer((_, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(chatReply('{"skills":["Rust"]}').json));
    });
    await new Promise<void>((resolve) => cloud.listen(0, "127.0.0.1", resolve));
    try {
      respond = () => failure(401);
      const cfg = config({
        textProvider: "ollama",
        byokBaseUrl: `http://127.0.0.1:${(cloud.address() as AddressInfo).port}/v1`,
      });
      const client = new AIClient({
        config: cfg,
        providers: createProviders(cfg),
        sleep: async () => {},
      });
      const { z } = await import("zod");
      const result = await client.generate("skillExtraction", {
        system: "s",
        user: "u",
        schema: z.object({ skills: z.array(z.string()) }),
        promptVersion: "v1",
      });
      expect(result).toMatchObject({ provider: "byok", value: { skills: ["Rust"] } });
      expect(result.warnings).toEqual(["The ollama provider rejected its credentials."]);
    } finally {
      await new Promise<void>((resolve) => cloud.close(() => resolve()));
    }
  });
});
