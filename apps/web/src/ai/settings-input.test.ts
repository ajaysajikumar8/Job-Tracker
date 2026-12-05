import { describe, expect, it } from "vitest";
import { parseAiPatch } from "./settings-input";

describe("parseAiPatch", () => {
  it.each(["ollama_base_url", "byok_base_url"])("takes only a web address for %s", (field) => {
    for (const address of ["http://localhost:11434/v1", "HTTPS://a.example/v1"])
      expect(parseAiPatch({ [field]: address }).ok).toBe(true);
    for (const address of [
      "ftp://a.example",
      "javascript:alert(1)",
      "data:text/plain,a",
      "localhost:11434",
    ])
      expect(parseAiPatch({ [field]: address })).toEqual({
        ok: false,
        errors: { [field]: "Enter a full address, starting with http:// or https://." },
      });
  });

  it("accepts only the fields that changed", () => {
    expect(parseAiPatch({ mode: "ollama", embedding_model: " nomic " })).toEqual({
      ok: true,
      patch: { mode: "ollama", embedding_model: "nomic" },
    });
    expect(parseAiPatch({})).toEqual({ ok: true, patch: {} });
  });

  it("gives a message per field, in plain words", () => {
    expect(
      parseAiPatch({
        mode: "magic",
        ollama_base_url: "localhost",
        byok_model: "  ",
        embedding_model: "",
      }),
    ).toEqual({
      ok: false,
      errors: {
        mode: "Choose off, Ollama or your own provider.",
        ollama_base_url: "Enter a full address, starting with http:// or https://.",
        byok_model: "Enter a model name, or use Reset to go back to the default.",
        embedding_model: "Enter a model name, or use Reset to go back to the default.",
      },
    });
  });

  it("accepts the reading choice, and says what to choose when it is wrong", () => {
    expect(parseAiPatch({ text_provider: "ollama" })).toEqual({
      ok: true,
      patch: { text_provider: "ollama" },
    });
    expect(parseAiPatch({ text_provider: "gemini" })).toEqual({
      ok: false,
      errors: { text_provider: "Choose your provider or Ollama." },
    });
  });

  it("refuses fields it does not know, and the API key (which has its own action)", () => {
    expect(parseAiPatch({ byok_api_key: "sk-x" }).ok).toBe(false);
    expect(parseAiPatch("nonsense")).toEqual({
      ok: false,
      errors: { form: "Those settings are not valid." },
    });
  });
});
