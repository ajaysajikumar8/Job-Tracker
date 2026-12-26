import Link from "next/link";
import { PreparednessFigures } from "../../../../components/jobs/preparedness-figures";
import { WriteControls } from "../../../../components/write-controls";
import type { JobPreparedness, SyllabusChoice } from "../../../../db/repositories/preparedness";
import { FULL_REVISIONS } from "../../../../syllabus/score";
import { SyllabusPicker } from "./syllabus-picker";

type Props = {
  jobId: string;
  current: JobPreparedness | null;
  choices: SyllabusChoice[];
};

/** How ready the learner is for this job, from the linked syllabus (ADR 0019). */
export function PreparednessSection({ jobId, current, choices }: Props) {
  const result = current?.result;
  return (
    <section aria-labelledby="preparedness" className="flex flex-col gap-4">
      <h2 id="preparedness" className="font-display text-title font-bold tracking-[-0.03em]">
        Preparedness
      </h2>
      {result ? (
        <>
          <PreparednessFigures {...result} />
          <p className="text-small text-ink-2">
            {result.done} of {result.topics} topics ticked in{" "}
            <Link href={`/learn/${current.subjectId}`} className="font-semibold underline">
              {current.title}
            </Link>
            . A topic is fully revised after {FULL_REVISIONS} revisions. This measures your own
            ticks, not your chance of passing.
          </p>
          {result.weakest.length > 0 && (
            <div>
              <h3 className="font-mono text-label tracking-widest text-ink-3 uppercase">
                Weakest topics
              </h3>
              <ul className="mt-1 border-t border-line">
                {result.weakest.map((topic) => (
                  <li
                    key={topic.id}
                    className="flex flex-wrap items-baseline gap-x-3 border-b border-line py-2 text-body"
                  >
                    <span className="min-w-0 flex-1">{topic.path}</span>
                    <span className="font-mono text-small text-ink-2">
                      {topic.done
                        ? `revised ${topic.revisions} of ${FULL_REVISIONS}`
                        : "not ticked"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : (
        <p className="text-body">
          Not set up.{" "}
          {current ? (
            <>
              <Link href={`/learn/${current.subjectId}`} className="font-semibold underline">
                {current.title}
              </Link>{" "}
              has no topics yet.
            </>
          ) : choices.length > 0 ? (
            "Choose the syllabus you are preparing for this job."
          ) : (
            <>
              Add a syllabus on{" "}
              <Link href="/learn" className="font-semibold underline">
                the Learn page
              </Link>{" "}
              first.
            </>
          )}
        </p>
      )}
      {choices.length > 0 && (
        <WriteControls>
          <SyllabusPicker jobId={jobId} value={current?.nodeId ?? null} choices={choices} />
        </WriteControls>
      )}
    </section>
  );
}
