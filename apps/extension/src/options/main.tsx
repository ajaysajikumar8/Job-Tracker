import "@fontsource/bricolage-grotesque/latin-700.css";
import "@fontsource/source-sans-3/latin-400.css";
import "@fontsource/source-sans-3/latin-600.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@jat/shared/tokens.css";
import "../styles.css";
import { type FormEvent, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  type ConnectionResult,
  hostPattern,
  looksLikePairingCode,
  normalizeAppUrl,
  testConnection,
} from "../api";
import { loadSettings, type Settings, saveSettings } from "../settings";

const MESSAGES: Record<ConnectionResult, string> = {
  paired: "Connected. The pairing code works.",
  wrong_code: "The pairing code is wrong or revoked. Copy a new one from Settings in the app.",
  wrong_origin: "The app refused this extension. Check that it was loaded from this repository.",
  demo: "That is the read-only demo. It accepts no clips.",
  app_error: "The app hit an error. Check its terminal, then try again.",
  not_the_app: "Something answered there, but it is not the job tracker. Check the address.",
  unreachable: "Cannot reach the app. Start it with pnpm dev or pnpm start, then try again.",
};

type Note = { ok: boolean; text: string };

function Options() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => {
    loadSettings().then(setSettings, () => setLoadFailed(true));
  }, []);

  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!settings) return;
    const appUrl = normalizeAppUrl(settings.appUrl);
    const code = settings.code.trim();
    if (!appUrl) {
      setNote({
        ok: false,
        text: "Use http://127.0.0.1 or localhost, or an https ts.net address.",
      });
      return;
    }
    if (!looksLikePairingCode(code)) {
      setNote({ ok: false, text: "That is not a pairing code. Copy it from Settings in the app." });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      // First, while the click still counts: the browser only asks for access during one.
      if (!(await chrome.permissions.request({ origins: [hostPattern(appUrl)] }))) {
        setNote({ ok: false, text: "The extension needs access to that address." });
      } else {
        await saveSettings({ appUrl, code });
        setSettings({ appUrl, code });
        const result = await testConnection(appUrl, code);
        setNote({ ok: result === "paired", text: MESSAGES[result] });
      }
    } catch {
      setNote({ ok: false, text: "The settings could not be saved." });
    }
    setBusy(false);
  }

  return (
    <main>
      <p className="label">Job Tracker Clipper</p>
      <h1>Settings</h1>
      <p className="lead">
        Pair this extension with your tracker. In the app, open Settings, then Browser clipper, and
        create a pairing code.
      </p>
      {loadFailed && (
        <p role="alert" className="note bad">
          The saved settings could not be read. Reload this page.
        </p>
      )}
      {!settings && !loadFailed && <p className="lead">Loading…</p>}
      {settings && (
        <form onSubmit={connect}>
          <label>
            App address
            <input
              value={settings.appUrl}
              onChange={(e) => setSettings({ ...settings, appUrl: e.target.value })}
              spellCheck={false}
              required
            />
          </label>
          <label>
            Pairing code
            <input
              type="password"
              value={settings.code}
              onChange={(e) => setSettings({ ...settings, code: e.target.value })}
              autoComplete="off"
              required
            />
          </label>
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? "Testing…" : "Save and test"}
          </button>
          <div aria-live="polite">
            {note && <p className={`note ${note.ok ? "ok" : "bad"}`}>{note.text}</p>}
          </div>
        </form>
      )}
    </main>
  );
}

const dark = matchMedia("(prefers-color-scheme: dark)");
const followScheme = () => document.documentElement.classList.toggle("dark", dark.matches);
dark.addEventListener("change", followScheme);
followScheme();
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <Options />
  </StrictMode>,
);
