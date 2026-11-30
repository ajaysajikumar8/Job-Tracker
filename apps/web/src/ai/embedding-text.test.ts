import { describe, expect, it } from "vitest";
import { jobEmbeddingText, MAX_EMBEDDING_CHARS, profileEmbeddingText } from "./embedding-text";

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

  it("puts the title and organisation first, then the description and skills, with spaces tidied", () => {
    expect(
      jobEmbeddingText({
        ...job,
        descriptionText: "Build   APIs.\n\nOn-call   rota.",
        extractedSkills: ["Go", " ", "SQL", 7],
      }),
    ).toBe("Backend Engineer at Acme\nBuild APIs. On-call rota.\nSkills: Go, SQL");
  });

  it("works from skills alone", () => {
    expect(jobEmbeddingText({ ...job, extractedSkills: ["Go"] })).toBe(
      "Backend Engineer at Acme\nSkills: Go",
    );
  });

  it("ignores skills that are not a list, and is capped", () => {
    expect(jobEmbeddingText({ ...job, descriptionText: "x", extractedSkills: "Go" })).toBe(
      "Backend Engineer at Acme\nx",
    );
    expect(jobEmbeddingText({ ...job, descriptionText: "y".repeat(20_000) })).toHaveLength(
      MAX_EMBEDDING_CHARS,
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

  it("joins resume text, skills and experience", () => {
    expect(
      profileEmbeddingText({
        resumeText: "Built  things",
        skills: ["Go", "SQL"],
        yearsOfExperience: 5,
      }),
    ).toBe("Built things\nSkills: Go, SQL\nExperience: 5 years");
  });

  it("works from skills alone, and is capped", () => {
    expect(
      profileEmbeddingText({ resumeText: null, skills: ["Go"], yearsOfExperience: undefined }),
    ).toBe("Skills: Go");
    expect(
      profileEmbeddingText({ resumeText: "z".repeat(20_000), skills: [], yearsOfExperience: 1 }),
    ).toHaveLength(MAX_EMBEDDING_CHARS);
  });
});
