import { describe, expect, it } from "vitest";
import type { AiConfig } from "../db/repositories/ai-config";
import type { Provider } from "./client";
import {
  checkEmbedding,
  checkProvider,
  missingModelNotice,
  probeEmbeddingModel,
  testAiConnection,
} from "./connection-test";
import { EMBEDDING_DIMENSIONS } from "./embedding-text";
import { type FailureKind, ProviderError, type TransientCause } from "./errors";

const vec = (n = EMBEDDING_DIMENSIONS) => Array.from({ length: n }, () => 0.5);
const provider = (patch: {
  chat?: string | FailureKind;
  embed?: number[][] | FailureKind;
}): Provider => ({
  chat: async () => {
    if (patch.chat === undefined) return '{"ok":true}';
    if (/^(transient|auth|bad_request|model_not_found)$/.test(patch.chat)) {
      throw new ProviderError(patch.chat as FailureKind);
    }
    return patch.chat;
  },
  embed: async () => {
    if (typeof patch.embed === "string") throw new ProviderError(patch.embed);
    return patch.embed ?? [vec()];
  },
});
const models = { chat: "chat-x", embedding: "embed-x" };

describe("checkProvider", () => {
  it("passes a provider that answers and returns 768 values", async () => {
    expect(await checkProvider(provider({}), models)).toEqual({
      chat: { ok: true, detail: '"chat-x" answered.' },
      embeddings: { ok: true, detail: '"embed-x" returns 768 values, as needed.' },
    });
  });

  it("says what is wrong in plain words for each kind of failure", async () => {
    const cases: [FailureKind, RegExp][] = [
      ["transient", /Could not connect/],
      ["auth", /key was rejected/],
      ["model_not_found", /does not have a model called "chat-x"/],
      ["bad_request", /refused the request/],
    ];
    for (const [kind, expected] of cases) {
      const result = await checkProvider(provider({ chat: kind }), models);
      expect(result.chat).toMatchObject({ ok: false, problem: expect.stringMatching(expected) });
      expect(result.embeddings.ok).toBe(true); // the two checks are independent
    }
  });

  it("words a temporary failure by its cause, not as 'is it running' for a cloud limit", async () => {
    const causes: [TransientCause, RegExp][] = [
      ["rate_limited", /limiting requests/],
      ["overloaded", /server error or is overloaded/],
      ["timeout", /No answer in time/],
      ["unreachable", /Could not connect/],
      ["not_an_api", /not like an OpenAI-compatible API/],
    ];
    for (const [cause, expected] of causes) {
      const failing: Provider = {
        chat: async () => {
          throw new ProviderError("transient", cause);
        },
        embed: async () => [vec()],
      };
      expect((await checkProvider(failing, models)).chat).toMatchObject({
        ok: false,
        problem: expect.stringMatching(expected),
      });
    }
  });

  it("reports a model that cannot embed, separately from chat", async () => {
    const result = await checkProvider(provider({ embed: "model_not_found" }), models);
    expect(result.chat.ok).toBe(true);
    expect(result.embeddings).toMatchObject({
      ok: false,
      problem: expect.stringContaining('"embed-x"'),
    });
  });

  it("refuses an embedding model of the wrong size, and says the size it returned", async () => {
    const result = await checkProvider(provider({ embed: [vec(1024)] }), models);
    expect(result.embeddings).toEqual({
      ok: false,
      problem:
        '"embed-x" returns 1024 values per text. This app needs exactly 768: pick another embedding model.',
    });
  });

  it("treats an empty chat reply or no vector at all as unusable", async () => {
    const result = await checkProvider(provider({ chat: "  ", embed: [] }), models);
    expect(result.chat).toMatchObject({
      ok: false,
      problem: expect.stringContaining("not in a usable form"),
    });
    expect(result.embeddings).toMatchObject({ ok: false });
    expect((await checkProvider(provider({ embed: [[]] }), models)).embeddings.ok).toBe(false);
  });

  it("lets a bug through", async () => {
    const broken: Provider = {
      chat: async () => {
        throw new TypeError("bug");
      },
      embed: async () => [vec()],
    };
    await expect(checkProvider(broken, models)).rejects.toThrow("bug");
  });
});

const CONFIG: AiConfig = {
  mode: "byok",
  ollamaBaseUrl: "http://localhost:11434/v1",
  embeddingModel: "embed-x",
  extractionModel: "local-x",
  byokBaseUrl: "https://cloud.test/v1",
  byokModel: "cloud-x",
  byokApiKey: "sk-SECRET",
  allowCloudPii: false,
  textProvider: "byok",
};

describe("testAiConnection", () => {
  const both = { ollama: provider({}), byok: provider({}) };

  it("has nothing to test when AI is off", async () => {
    expect(await testAiConnection({ ...CONFIG, mode: "none" }, both)).toEqual([]);
  });

  it("tests only Ollama in mode ollama", async () => {
    const reports = await testAiConnection({ ...CONFIG, mode: "ollama" }, both);
    expect(reports.map((r) => r.provider)).toEqual(["ollama"]);
  });

  it("tests only your own provider in mode byok, never Ollama", async () => {
    const seen: string[] = [];
    const spy = (name: string): Provider => ({
      chat: async ({ model }) => {
        seen.push(`${name}:${model}`);
        return "{}";
      },
      embed: async ({ model }) => {
        seen.push(`${name}:${model}`);
        return [vec()];
      },
    });
    const reports = await testAiConnection(CONFIG, { ollama: spy("ollama"), byok: spy("byok") });
    expect(reports.map((r) => r.provider)).toEqual(["byok"]);
    expect(seen.sort()).toEqual(["byok:cloud-x", "byok:embed-x"]);
  });

  it("checks Ollama's reading too, but only when Ollama is chosen to read first", async () => {
    const asked: string[] = [];
    const watched: Provider = {
      chat: async ({ model }) => {
        asked.push(model);
        return "{}";
      },
      embed: async () => [vec()],
    };
    const providers = { ollama: watched, byok: provider({}) };

    const provider1 = await testAiConnection({ ...CONFIG, textProvider: "byok" }, providers);
    expect(provider1[0]).not.toHaveProperty("ollamaReading");
    expect(asked).toEqual([]);

    const ollama1 = await testAiConnection({ ...CONFIG, textProvider: "ollama" }, providers);
    expect(ollama1[0]).toMatchObject({ ollamaReading: { ok: true } });
    expect(asked).toEqual(["local-x"]);
  });

  it("reports why Ollama cannot read, and leaves your provider's own result alone", async () => {
    const [report] = await testAiConnection(
      { ...CONFIG, textProvider: "ollama" },
      { ollama: provider({ chat: "model_not_found" }), byok: provider({}) },
    );
    expect(report).toMatchObject({
      chat: { ok: true },
      ollamaReading: { ok: false, problem: 'It does not have a model called "local-x".' },
    });
  });

  it("does not check Ollama's reading in mode ollama (it is the provider) or when nothing is set up", async () => {
    const [own] = await testAiConnection(
      { ...CONFIG, mode: "ollama", textProvider: "ollama" },
      { ollama: provider({}), byok: provider({}) },
    );
    expect(own).not.toHaveProperty("ollamaReading");
    const [setup] = await testAiConnection(
      { ...CONFIG, byokApiKey: undefined, textProvider: "ollama" },
      { ollama: provider({}), byok: provider({}) },
    );
    expect(setup).toEqual({ provider: "byok", setup: "Set a key first." });
  });

  it("asks Ollama about matching only when your provider lacks the embedding model", async () => {
    const ollamaCalls: string[] = [];
    const watched = (patch: Parameters<typeof provider>[0]): Provider => {
      const inner = provider(patch);
      return {
        chat: inner.chat,
        embed: async (request) => {
          ollamaCalls.push(request.model);
          return inner.embed(request);
        },
      };
    };

    const serves = await testAiConnection(CONFIG, {
      ollama: watched({}),
      byok: provider({ embed: "model_not_found" }),
    });
    expect(serves[0]).toMatchObject({
      embeddings: { ok: false, kind: "model_not_found" },
      chat: { ok: true },
      ollamaMatching: { ok: true },
    });
    expect(ollamaCalls).toEqual(["embed-x"]);

    ollamaCalls.length = 0;
    const cannot = await testAiConnection(CONFIG, {
      ollama: watched({ embed: "transient" }),
      byok: provider({ embed: "model_not_found" }),
    });
    expect(cannot[0]).toMatchObject({ ollamaMatching: { ok: false } });

    ollamaCalls.length = 0;
    for (const byok of [provider({}), provider({ embed: "transient" })]) {
      const [report] = await testAiConnection(CONFIG, { ollama: watched({}), byok });
      expect(report).not.toHaveProperty("ollamaMatching");
    }
    expect(ollamaCalls).toEqual([]);
  });

  it("says what is missing instead of calling a cloud provider that is not set up", async () => {
    const untouched: Provider = {
      chat: async () => {
        throw new Error("must not be called");
      },
      embed: async () => {
        throw new Error("must not be called");
      },
    };
    const none = await testAiConnection(
      { ...CONFIG, byokBaseUrl: undefined, byokModel: undefined, byokApiKey: undefined },
      { ollama: provider({}), byok: untouched },
    );
    expect(none).toEqual([{ provider: "byok", setup: "Set an address, a model, a key first." }]);
    const keyOnly = await testAiConnection(
      { ...CONFIG, byokApiKey: undefined },
      { ollama: provider({}), byok: untouched },
    );
    expect(keyOnly).toEqual([{ provider: "byok", setup: "Set a key first." }]);
  });

  it("never puts the key or an address in a report", async () => {
    const reports = await testAiConnection(CONFIG, {
      ollama: provider({ chat: "auth" }),
      byok: provider({ embed: "transient" }),
    });
    const text = JSON.stringify(reports);
    expect(text).not.toContain("sk-SECRET");
    expect(text).not.toMatch(/https?:\/\//);
  });
});

describe("checkEmbedding", () => {
  it("passes a model that exists and returns 768 values", async () => {
    expect(await checkEmbedding(provider({}), "embed-x")).toEqual({
      ok: true,
      detail: '"embed-x" returns 768 values, as needed.',
    });
  });

  it("refuses a model of another size, naming the size", async () => {
    expect(await checkEmbedding(provider({ embed: [vec(1024)] }), "mxbai")).toEqual({
      ok: false,
      problem:
        '"mxbai" returns 1024 values per text. This app needs exactly 768: pick another embedding model.',
    });
  });
});

describe("a refused embedding request", () => {
  it("points at the size setting, which is the likeliest cause, and says so for embeddings only", async () => {
    const result = await checkProvider(
      provider({ chat: "bad_request", embed: "bad_request" }),
      models,
    );
    expect(result.embeddings).toMatchObject({
      ok: false,
      problem: expect.stringContaining("size setting this app sends for embeddings"),
    });
    expect(result.chat).toEqual({
      ok: false,
      problem: "It refused the request.",
      kind: "bad_request",
    });
  });
});

describe("probeEmbeddingModel", () => {
  const both = (ollama: Provider, byok: Provider) => ({ ollama, byok });

  it("passes when Ollama serves the model", async () => {
    expect(
      (await probeEmbeddingModel(CONFIG, "embed-x", both(provider({}), provider({})))).ok,
    ).toBe(true);
  });

  it("passes when only the cloud provider serves it", async () => {
    const result = await probeEmbeddingModel(
      CONFIG,
      "embed-x",
      both(provider({ embed: "model_not_found" }), provider({})),
    );
    expect(result.ok).toBe(true);
  });

  it("does not look at the cloud provider in mode ollama, or when it is not set up", async () => {
    const cloudOnly = both(provider({ embed: "model_not_found" }), provider({}));
    expect(
      (await probeEmbeddingModel({ ...CONFIG, mode: "ollama" }, "embed-x", cloudOnly)).ok,
    ).toBe(false);
    expect(
      (await probeEmbeddingModel({ ...CONFIG, byokApiKey: undefined }, "embed-x", cloudOnly)).ok,
    ).toBe(false);
  });

  it("refuses with the first provider's reason when none can serve the model", async () => {
    const result = await probeEmbeddingModel(
      CONFIG,
      "mxbai",
      both(provider({ embed: [vec(1024)] }), provider({ embed: "model_not_found" })),
    );
    expect(result).toMatchObject({
      ok: false,
      problem: expect.stringContaining("returns 1024 values"),
    });
  });
});

describe("missingModelNotice", () => {
  const ok = { ok: true, detail: "fine" } as const;

  it("is a warning, not a failure, when Ollama has the model", () => {
    expect(missingModelNotice("nomic", ok)).toEqual({
      tone: "warn",
      name: "Matching: done by Ollama",
      text: 'Your provider does not have "nomic". Ollama on this computer has it and does the matching instead.',
    });
  });

  it("says neither has it, once, when Ollama lacks the model too", () => {
    const notice = missingModelNotice("nomic", {
      ok: false,
      problem: "x",
      kind: "model_not_found",
    });
    expect(notice.tone).toBe("bad");
    expect(notice.text).toBe(
      'Neither your provider nor Ollama on this computer has "nomic". Pick a "Model for matching" that your provider offers and that returns 768 values, or add the model to Ollama.',
    );
  });

  it("gives Ollama's own reason when it cannot be used, and a way forward", () => {
    const notice = missingModelNotice("nomic", {
      ok: false,
      problem: "Could not connect. Check the address, and that the server is running.",
      kind: "transient",
    });
    expect(notice.tone).toBe("bad");
    expect(notice.text).toBe(
      'Your provider does not have "nomic", and Ollama on this computer could not be used instead (Could not connect. Check the address, and that the server is running.) Pick a "Model for matching" that your provider offers and that returns 768 values, or check that Ollama is running and has this model.',
    );
  });

  it("never repeats the model-not-found sentence", () => {
    const text = missingModelNotice("nomic", {
      ok: false,
      problem: 'It does not have a model called "nomic".',
      kind: "model_not_found",
    }).text;
    expect(text).not.toContain("does not have a model called");
  });
});
