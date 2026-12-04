import { useEffect, useState } from "react";
import { appLink, checkHealth, type Health } from "../api";
import { type Draft, type Errors, fromPayload, toPayload } from "../draft";
import { ask, type Note, type Reply, type Request, sentNote } from "../messages";
import { mount } from "../mount";
import { loadSettings, type Settings } from "../settings";
import { ClipForm } from "./clip-form";
import { useDraft } from "./use-draft";
import { useOutbox } from "./use-outbox";
import { Waiting } from "./waiting";

const HEALTH: Record<Health | "checking", { tone: string; text: string }> = {
  checking: { tone: "", text: "Checking the app…" },
  ok: { tone: "ok", text: "App is running" },
  demo: { tone: "bad", text: "Read-only demo" },
  down: { tone: "warn", text: "Can't reach the app" },
};

type Result = Note & { link?: string | null };

function Popup() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [health, setHealth] = useState<Health | "checking">("checking");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [result, setResult] = useState<Result | null>(null);
  /** A waiting clip taken back into the form. */
  const [fixing, setFixing] = useState<Draft | null>(null);
  const page = useDraft();
  const entries = useOutbox();

  useEffect(() => {
    loadSettings().then(
      (loaded) => {
        setSettings(loaded);
        checkHealth(loaded.appUrl).then(setHealth);
      },
      () => setLoadFailed(true),
    );
  }, []);

  if (loadFailed) {
    return (
      <p role="alert" className="note bad">
        The saved settings could not be read. Close the popup and try again.
      </p>
    );
  }
  if (!settings) return <p className="lead">Loading…</p>;
  const { appUrl, code } = settings;

  /** Asks the worker to act, and says what came of it. */
  async function run(request: Request): Promise<boolean> {
    setBusy(true);
    setResult(null);
    let reply: Reply = { ok: false };
    try {
      reply = await ask(request);
    } catch {
      // The worker could not be reached; said below.
    }
    setBusy(false);
    // The answer appears at the top, and the button was at the bottom.
    window.scrollTo({ top: 0 });
    if (!reply.ok) {
      setResult({ tone: "bad", text: "The extension could not save that. Try again." });
    } else if (reply.sent) {
      const { sent } = reply;
      setResult({
        ...sentNote(sent, appUrl),
        link: sent.result.kind === "delivered" ? appLink(appUrl, sent.result.href) : null,
      });
    }
    return reply.ok;
  }

  const shown = fixing ?? (page.state.status === "ready" ? page.state.draft : null);

  async function send() {
    if (!shown) return;
    const clip = toPayload(shown);
    setErrors(clip.ok ? {} : clip.errors);
    if (!clip.ok || !(await run({ type: "clip", payload: clip.payload }))) return;
    if (fixing) setFixing(null);
    else await page.forget();
  }

  const status = HEALTH[health];
  return (
    <main>
      <header className="row">
        <div>
          <p className="label">Job Tracker Clipper</p>
          <h1>Clip this job</h1>
        </div>
        <button type="button" className="quiet" onClick={() => chrome.runtime.openOptionsPage()}>
          Settings
        </button>
      </header>
      <p className={`state dot ${status.tone}`} role="status">
        {status.text}
      </p>

      {!code && (
        <p className="note warn">
          Not paired yet. Open Settings and paste a pairing code from the app.
        </p>
      )}
      <div aria-live="polite">
        {result && (
          <p className={`note ${result.tone}`}>
            {result.text}{" "}
            {result.link && (
              <a href={result.link} target="_blank" rel="noreferrer">
                Open it
              </a>
            )}
          </p>
        )}
      </div>

      {!fixing && page.state.status === "loading" && <p className="lead">Reading the page…</p>}
      {!fixing && page.state.status === "no_page" && (
        <p className="lead">
          There is no web page to clip here. Open a job posting, then click the clipper again.
        </p>
      )}
      {!fixing && page.state.status === "failed" && (
        <p role="alert" className="note bad">
          This tab could not be read. Close the popup and try again.
        </p>
      )}
      {code && shown && (
        <>
          {fixing ? (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setErrors({});
                setFixing(null);
              }}
            >
              Back to this page
            </button>
          ) : (
            <div className="row">
              <p className="lead">
                {shown.readable
                  ? "Check the fields before sending."
                  : "This page can't be read. Only its address and title were taken."}
              </p>
              <button type="button" className="quiet" disabled={busy} onClick={page.reread}>
                Read page again
              </button>
            </div>
          )}
          <ClipForm
            draft={shown}
            errors={errors}
            busy={busy}
            onChange={fixing ? setFixing : page.edit}
            onSubmit={send}
          />
        </>
      )}

      <Waiting
        entries={entries}
        appUrl={appUrl}
        busy={busy}
        onRetry={(id) => run({ type: "retry", id })}
        onEdit={(entry) => {
          setErrors({});
          setResult(null);
          setFixing(fromPayload(entry.payload));
        }}
        onDiscard={(id) => run({ type: "discard", id })}
      />
    </main>
  );
}

mount(<Popup />);
