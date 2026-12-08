import Link from "next/link";
import type { Lookups } from "../../../../db/repositories/lookups";
import {
  categoryRank,
  checkBreakdown,
  isAdditive,
  type VacancyBreakdown,
} from "../../../../jobs/vacancies";

type Props = {
  jobId: string;
  breakdown: VacancyBreakdown;
  total: number | null;
  categories: Lookups["categories"];
  /** The user's own category, listed first. */
  own: string | undefined;
  readOnly: boolean;
};

/** Seats per category, with a prompt when the main rows and the total disagree. */
export function VacancyBreakdownSection({
  jobId,
  breakdown,
  total,
  categories,
  own,
  readOnly,
}: Props) {
  const labels = new Map(categories.map((category) => [category.key, category.label]));
  const rows = Object.entries(breakdown).sort(
    ([a], [b]) => categoryRank(a, own) - categoryRank(b, own),
  );
  const check = checkBreakdown(total, breakdown);

  return (
    <section aria-labelledby="seats" className="flex flex-col gap-3">
      <h2 id="seats" className="font-display text-brand font-bold tracking-[-0.02em]">
        Vacancies by category
      </h2>
      {check.status === "mismatch" && (
        <p
          role="status"
          className="rounded-sm border border-warn bg-warn-bg p-3 text-table text-warn"
        >
          The categories add up to {check.sum}, but the total is {total}. Check the notification
          {readOnly ? "." : " and "}
          {!readOnly && (
            <Link href={`/jobs/${jobId}/edit`} className="font-semibold underline">
              edit the job
            </Link>
          )}
          {!readOnly && "."}
        </p>
      )}
      <table className="w-full max-w-md border-t border-ink text-table">
        <thead className="sr-only">
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Seats</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([key, seats]) => (
            <tr key={key} className="border-b border-line">
              <th scope="row" className="py-2 text-left font-semibold">
                {labels.get(key) ?? key}
                {key === own && (
                  <span className="ml-1 text-caption text-ink-3"> your category</span>
                )}
                {!isAdditive(key) && (
                  <span className="ml-1 text-caption font-normal text-ink-3">
                    {" "}
                    within the main rows
                  </span>
                )}
              </th>
              <td className="py-2 text-right font-mono tabular-nums">{seats}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
