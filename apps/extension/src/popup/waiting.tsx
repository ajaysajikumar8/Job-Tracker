import { failureNote } from "../messages";
import { type Entry, entryId } from "../outbox";

type Props = {
  entries: Entry[];
  appUrl: string;
  busy: boolean;
  onRetry(id?: string): void;
  onEdit(entry: Entry): void;
  onDiscard(id: string): void;
};

const name = ({ payload }: Entry) =>
  payload.candidate.title ?? payload.candidate.organization ?? payload.source_url;

/** Clips the app does not have yet. */
export function Waiting({ entries, appUrl, busy, onRetry, onEdit, onDiscard }: Props) {
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="waiting">
      <div className="row">
        <h2 id="waiting">Not sent yet ({entries.length})</h2>
        {entries.some((entry) => entry.state === "pending") && (
          <button type="button" className="quiet" disabled={busy} onClick={() => onRetry()}>
            Retry now
          </button>
        )}
      </div>
      <ul>
        {entries.map((entry) => {
          const id = entryId(entry);
          const note = entry.failure && failureNote(entry.failure, appUrl, entry.reason);
          const stuck = entry.state === "attention";
          return (
            <li key={id}>
              <strong>{name(entry)}</strong>
              <span className={`state ${stuck ? "bad" : "warn"}`}>
                {entry.state === "sending" ? "Sending…" : stuck ? "Needs attention" : "Waiting"}
              </span>
              {stuck && note && <p>{note.text}</p>}
              {entry.state !== "sending" && (
                <div className="row start">
                  {stuck && (
                    <>
                      <button
                        type="button"
                        className="quiet"
                        disabled={busy}
                        onClick={() => onRetry(id)}
                      >
                        Try again
                      </button>
                      <button
                        type="button"
                        className="quiet"
                        disabled={busy}
                        onClick={() => onEdit(entry)}
                      >
                        Edit
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="quiet"
                    disabled={busy}
                    onClick={() => onDiscard(id)}
                  >
                    Discard
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
