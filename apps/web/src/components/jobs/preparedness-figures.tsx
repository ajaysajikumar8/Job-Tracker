/** The three figures, always together: the score alone hides where the gap is (ADR 0019). */
export function PreparednessFigures({
  score,
  coverage,
  confidence,
}: {
  score: number;
  coverage: number;
  confidence: number;
}) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-4 font-mono tabular-nums">
      <span className="text-brand font-semibold">{score}% ready</span>
      <span className="text-small text-ink-2">
        coverage {coverage}% · revision {confidence}%
      </span>
    </span>
  );
}
