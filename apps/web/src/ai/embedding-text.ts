/** The vector size is fixed by the schema (ADR 0004), so no other size is ever stored. */
export const EMBEDDING_DIMENSIONS = 768;

/** One model call. About 1,500 tokens: inside the 2K-token context Ollama lists for both local embedding models. */
export const CHUNK_CHARS = 6000;
/** Bounds the time and cost of one very long text. Anything after the last chunk is not read. */
export const MAX_CHUNKS = 4;
/** Repeated between chunks, so a name on a boundary is whole in one of them. */
const CHUNK_OVERLAP = 200;

/** Bump when the text a vector is made from changes: stored vectors are then made again. */
export const EMBEDDING_RECIPE_VERSION = 2;

export const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

/** Pieces of at most `size` characters, cut after a sentence or a word where there is one. */
export function splitText(text: string, size = CHUNK_CHARS): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length && chunks.length < MAX_CHUNKS) {
    let end = start + size;
    if (end < text.length) {
      const window = text.slice(start, end);
      const sentence = window.lastIndexOf(". ");
      const word = window.lastIndexOf(" ");
      if (sentence > size / 2) end = start + sentence + 1;
      else if (word > size / 2) end = start + word;
    }
    chunks.push(text.slice(start, end).trim());
    if (end >= text.length) break;
    start = end - CHUNK_OVERLAP;
  }
  return chunks;
}

/** Ends the short, structured part of an embedding text. `clean` leaves no blank line in the rest. */
const HEADER_END = "\n\n";

const joinText = (header: string[], body: string) =>
  [header.filter(Boolean).join("\n"), body].filter(Boolean).join(HEADER_END);

/**
 * What is sent to the model for one embedding text. A long body is split, and every chunk starts
 * with the header, so no chunk loses what the text is about. `weight` is the body in the chunk.
 */
export function embeddingChunks(text: string): { text: string; weight: number }[] {
  const at = text.indexOf(HEADER_END);
  const header = at === -1 ? "" : `${text.slice(0, at).slice(0, CHUNK_CHARS / 2)}\n`;
  const body = at === -1 ? text : text.slice(at + HEADER_END.length);
  return splitText(body, CHUNK_CHARS - header.length).map((chunk) => ({
    text: header + chunk,
    weight: chunk.length,
  }));
}

const unit = (vector: readonly number[]) => {
  const length = Math.hypot(...vector);
  return length === 0 ? [...vector] : vector.map((value) => value / length);
};

/** One vector for a text embedded in chunks: the weighted average of their directions. */
export function poolVectors(parts: readonly { vector: number[]; weight: number }[]): number[] {
  const [first] = parts;
  if (!first) throw new Error("There is no vector to pool");
  if (parts.length === 1) return first.vector;
  const sum = new Array<number>(first.vector.length).fill(0);
  for (const { vector, weight } of parts) {
    unit(vector).forEach((value, i) => {
      sum[i] = (sum[i] ?? 0) + value * weight;
    });
  }
  return unit(sum);
}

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
  return joinText(
    [
      `${clean(job.title)} at ${clean(job.organization)}`,
      skills.length > 0 ? `Skills: ${skills.join(", ")}` : "",
    ],
    description,
  );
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
  return joinText(
    [
      skills.length > 0 ? `Skills: ${skills.join(", ")}` : "",
      profile.yearsOfExperience === undefined
        ? ""
        : `Experience: ${profile.yearsOfExperience} years`,
    ],
    resume,
  );
}
