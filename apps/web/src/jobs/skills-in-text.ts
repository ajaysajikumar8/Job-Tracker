import { dedupeIgnoringCase } from "../db/validation";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Which of these skills the text names as whole words: "Java" is not found in "JavaScript", nor "C" in "C++". */
export function skillsNamedIn(text: string, skills: readonly string[]): string[] {
  const haystack = text.replace(/\s+/g, " ");
  return dedupeIgnoringCase(skills.map((skill) => skill.trim()).filter(Boolean)).filter((skill) =>
    new RegExp(`(?<![\\p{L}\\p{N}])${escaped(skill)}(?![\\p{L}\\p{N}+#])`, "iu").test(haystack),
  );
}
