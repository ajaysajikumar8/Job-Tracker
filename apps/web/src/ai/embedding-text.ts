/** The vector size is fixed by the schema (ADR 0004), so no other size is ever stored. */
export const EMBEDDING_DIMENSIONS = 768;

/** About 1,500 tokens: inside the 2K-token context Ollama lists for nomic-embed-text and embeddinggemma. */
export const MAX_EMBEDDING_CHARS = 6000;

export const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

/** What describes a private job to the matcher, or "" when there is nothing to describe it with. */
export function jobEmbeddingText(job: {
  title: string;
  organization: string;
  descriptionText: string | null;
  extractedSkills: unknown;
}): string {
  const description = clean(job.descriptionText);
  const skills = Array.isArray(job.extractedSkills)
    ? job.extractedSkills.filter((s): s is string => typeof s === "string" && s.trim() !== "")
    : [];
  if (description === "" && skills.length === 0) return "";
  return [
    `${clean(job.title)} at ${clean(job.organization)}`,
    description,
    skills.length > 0 ? `Skills: ${skills.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_EMBEDDING_CHARS);
}

/** What describes the person to the matcher: resume text, skills and experience. "" when there is none. */
export function profileEmbeddingText(profile: {
  resumeText: string | null;
  skills: readonly string[] | undefined;
  yearsOfExperience: number | undefined;
}): string {
  const resume = clean(profile.resumeText);
  const skills = (profile.skills ?? []).map((s) => s.trim()).filter(Boolean);
  if (resume === "" && skills.length === 0) return "";
  return [
    resume,
    skills.length > 0 ? `Skills: ${skills.join(", ")}` : "",
    profile.yearsOfExperience === undefined ? "" : `Experience: ${profile.yearsOfExperience} years`,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_EMBEDDING_CHARS);
}
