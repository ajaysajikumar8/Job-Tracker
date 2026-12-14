import Link from "next/link";
import { Suspense } from "react";
import { loadSkillGap } from "../../db/repositories/bound";
import type { SkillGapView } from "../../db/repositories/skills";
import type { SkillAdvice } from "../../jobs/skill-gap";
import { ErrorState, Loading } from "../ui/data-states";
import { WriteControls } from "../write-controls";
import { AddSkillButton } from "./add-skill-button";

const label = "font-mono text-label tracking-widest text-ink-3 uppercase";

/** Focus skills first, then what the open private jobs ask for that the profile lacks. */
export function NextSkillPanel() {
  return (
    <section aria-labelledby="next-skill" className="flex min-w-0 flex-col gap-3">
      <h2
        id="next-skill"
        tabIndex={-1}
        className="font-display text-title font-bold tracking-[-0.03em]"
      >
        Next skill to learn
      </h2>
      <Suspense fallback={<Loading label="Loading skills" rows={3} />}>
        <Advice />
      </Suspense>
    </section>
  );
}

async function Advice() {
  let gap: SkillGapView;
  try {
    gap = await loadSkillGap();
  } catch {
    return <ErrorState>The skills could not be read.</ErrorState>;
  }
  return (
    <>
      {gap.focus.length > 0 && (
        <>
          <h3 className={label}>Your focus</h3>
          <Skills entries={gap.focus} jobs={gap.jobs} focus />
          <p className="text-small">
            <Link href="/profile" className="font-semibold underline">
              Manage focus skills
            </Link>
          </p>
        </>
      )}
      <h3 className={label}>Asked for, not on your profile</h3>
      {gap.next.length > 0 ? (
        <>
          <Skills entries={gap.next} jobs={gap.jobs} />
          <p className="text-caption text-ink-3">
            Counted over private jobs that are not rejected and have had their skills read.
          </p>
        </>
      ) : (
        <p className="max-w-prose text-body text-ink-2">{nothingNext(gap)}</p>
      )}
    </>
  );
}

function nothingNext(gap: SkillGapView) {
  if (gap.aiOff) {
    return (
      <>
        This needs AI skill extraction.{" "}
        <Link href="/settings/ai" className="font-semibold underline">
          Turn AI on in Settings
        </Link>{" "}
        and skills are read from your private job descriptions.
      </>
    );
  }
  if (gap.tracked === 0) return "Add a private job to see which skills are asked for.";
  if (gap.jobs === 0) {
    return "No skills have been found in your private jobs yet. The background worker reads them from each job's description.";
  }
  return gap.focus.length > 0
    ? "Nothing else: your profile or focus list has every other skill these jobs ask for."
    : "Your profile already lists every skill these jobs ask for.";
}

function Skills({
  entries,
  jobs,
  focus,
}: {
  entries: SkillAdvice[];
  jobs: number;
  focus?: boolean;
}) {
  return (
    <WriteControls>
      <ol className="border-t border-ink">
        {entries.map((entry) => (
          <li
            key={entry.skill}
            className="flex items-center gap-3 border-b border-line px-2 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <span className="block text-body font-semibold wrap-break-word">{entry.skill}</span>
              {jobs > 0 && (
                <span className="block text-small text-ink-2">
                  {entry.asked === 0 ? (
                    "No counted job asks for it"
                  ) : (
                    <>
                      Needed by <span className="font-mono">{entry.asked}</span> of{" "}
                      <span className="font-mono">{jobs}</span> {jobs === 1 ? "job" : "jobs"}
                      {entry.beside && `, listed with ${entry.beside}, which you know`}
                    </>
                  )}
                </span>
              )}
            </div>
            <AddSkillButton skill={entry.skill} focus={focus} />
          </li>
        ))}
      </ol>
    </WriteControls>
  );
}
