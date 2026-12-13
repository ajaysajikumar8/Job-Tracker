import { describe, expect, it } from "vitest";
import {
  CHUNK_CHARS,
  embeddingChunks,
  jobEmbeddingText,
  MAX_CHUNKS,
  poolVectors,
  profileEmbeddingText,
  splitText,
} from "./embedding-text";

const job = {
  title: "Backend Engineer",
  organization: "Acme",
  descriptionText: null,
  extractedSkills: null,
};

describe("jobEmbeddingText", () => {
  it("is empty when there is nothing to describe the job but its name", () => {
    expect(jobEmbeddingText(job)).toBe("");
    expect(jobEmbeddingText({ ...job, descriptionText: "  \n ", extractedSkills: [] })).toBe("");
  });

  it("puts the title, organisation and skills before the description, with spaces tidied", () => {
    expect(
      jobEmbeddingText({
        ...job,
        descriptionText: "Build   APIs.\n\nOn-call   rota.",
        extractedSkills: ["Go", " ", "SQL", 7],
      }),
    ).toBe("Backend Engineer at Acme\nSkills: Go, SQL\n\nBuild APIs. On-call rota.");
  });

  it("works from skills alone", () => {
    expect(jobEmbeddingText({ ...job, extractedSkills: ["Go"] })).toBe(
      "Backend Engineer at Acme\nSkills: Go",
    );
  });

  it("ignores skills that are not a list", () => {
    expect(jobEmbeddingText({ ...job, descriptionText: "x", extractedSkills: "Go" })).toBe(
      "Backend Engineer at Acme\n\nx",
    );
  });
});

describe("profileEmbeddingText", () => {
  it("is empty without resume text or skills, even with years of experience", () => {
    expect(
      profileEmbeddingText({ resumeText: null, skills: undefined, yearsOfExperience: 4 }),
    ).toBe("");
    expect(
      profileEmbeddingText({ resumeText: "  ", skills: [" "], yearsOfExperience: undefined }),
    ).toBe("");
  });

  it("puts skills and experience before the resume text", () => {
    expect(
      profileEmbeddingText({
        resumeText: "Built  things",
        skills: ["Go", "SQL"],
        yearsOfExperience: 5,
      }),
    ).toBe("Skills: Go, SQL\nExperience: 5 years\n\nBuilt things");
  });

  it("works from skills alone", () => {
    expect(
      profileEmbeddingText({ resumeText: null, skills: ["Go"], yearsOfExperience: undefined }),
    ).toBe("Skills: Go");
  });
});

const words = (count: number) => Array.from({ length: count }, (_, i) => `w${i}`).join(" ");

describe("splitText", () => {
  it("keeps a short text whole and returns nothing for an empty one", () => {
    expect(splitText("Build APIs.")).toEqual(["Build APIs."]);
    expect(splitText("")).toEqual([]);
  });

  it("reads to the end, cutting between words and overlapping the pieces", () => {
    const text = words(2000);
    const chunks = splitText(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= CHUNK_CHARS)).toBe(true);
    expect(chunks.at(-1)?.endsWith("w1999")).toBe(true);
    const all = new Set(text.split(" "));
    for (const chunk of chunks) for (const word of chunk.split(" ")) all.delete(word);
    expect(all.size).toBe(0);
  });

  it("stops after the last chunk, even for text with nowhere to cut", () => {
    expect(splitText("y".repeat(100_000))).toHaveLength(MAX_CHUNKS);
  });
});

describe("embeddingChunks", () => {
  it("starts every chunk of a long job with its title and skills", () => {
    const chunks = embeddingChunks(
      jobEmbeddingText({ ...job, descriptionText: words(2000), extractedSkills: ["Go"] }),
    );
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text.startsWith("Backend Engineer at Acme\nSkills: Go\n")).toBe(true);
      expect(chunk.text.length).toBeLessThanOrEqual(CHUNK_CHARS);
    }
  });

  it("splits a text that has no header", () => {
    expect(embeddingChunks("Skills: Go")).toEqual([{ text: "Skills: Go", weight: 10 }]);
  });
});

describe("poolVectors", () => {
  it("leaves a single vector as the model made it", () => {
    expect(poolVectors([{ vector: [3, 4], weight: 10 }])).toEqual([3, 4]);
  });

  it("averages directions by weight and returns a unit vector", () => {
    const [x = 0, y = 0] = poolVectors([
      { vector: [10, 0], weight: 3 },
      { vector: [0, 1], weight: 4 },
    ]);
    expect(x).toBeCloseTo(0.6);
    expect(y).toBeCloseTo(0.8);
  });
});
