export type SkillAdvice = {
  skill: string;
  /** How many of the jobs ask for it. */
  asked: number;
  /** The user's own skill most often asked for in those same jobs. */
  beside: string | null;
};

export type SkillGap = {
  /** Jobs with at least one skill: what `asked` is counted out of. */
  jobs: number;
  /** The skills the user chose, most asked for first. */
  focus: SkillAdvice[];
  /** Asked for, and neither on the profile nor chosen already. */
  next: SkillAdvice[];
};

const NEXT_LIMIT = 5;

/** Two names are the same skill when only their case or spacing differs. */
export const skillKey = (name: string) => name.replace(/\s+/g, " ").trim().toLowerCase();

/** One entry per skill, the first spelling kept. */
function bySkill(skills: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const raw of skills) {
    const name = raw.replace(/\s+/g, " ").trim();
    const key = skillKey(name);
    if (name && !found.has(key)) found.set(key, name);
  }
  return found;
}

/**
 * Ranks skills by how many jobs ask for them, then by how many of those jobs also ask for a skill
 * the user has. Names are compared as written: "React" and "React.js" count apart.
 */
export function skillGap(input: {
  jobs: readonly (readonly string[])[];
  own: readonly string[];
  focus: readonly string[];
}): SkillGap {
  const own = bySkill(input.own);
  const focus = bySkill(input.focus);
  const jobs = input.jobs.map(bySkill).filter((job) => job.size > 0);

  const demand = new Map<string, string>();
  for (const job of jobs) {
    for (const [key, name] of job) if (!demand.has(key)) demand.set(key, name);
  }

  const measure = (key: string, skill: string) => {
    const asking = jobs.filter((job) => job.has(key));
    const shared = new Map<string, number>();
    let near = 0;
    for (const job of asking) {
      const known = [...job.keys()].filter((other) => other !== key && own.has(other));
      if (known.length > 0) near++;
      for (const other of known) shared.set(other, (shared.get(other) ?? 0) + 1);
    }
    const [top] = [...shared].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
    const advice: SkillAdvice = {
      skill,
      asked: asking.length,
      beside: top ? (own.get(top[0]) ?? null) : null,
    };
    return { advice, near };
  };

  return {
    jobs: jobs.length,
    focus: [...focus]
      .map(([key, name]) => measure(key, name).advice)
      .sort((a, b) => b.asked - a.asked),
    next: [...demand]
      .filter(([key]) => !own.has(key) && !focus.has(key))
      .map(([key, name]) => measure(key, name))
      .sort(
        (a, b) =>
          b.advice.asked - a.advice.asked ||
          b.near - a.near ||
          a.advice.skill.localeCompare(b.advice.skill),
      )
      .slice(0, NEXT_LIMIT)
      .map((found) => found.advice),
  };
}
