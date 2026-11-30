"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { CheckResult, ProviderReport } from "../ai/connection-test";
import {
  resetAiFieldAction,
  saveAiSettingsAction,
  saveByokKeyAction,
  setCloudConsentAction,
  testAiConnectionAction,
} from "../app/(app)/settings/ai-actions";
import type { AiConfigView, AiField, AiSource } from "../db/repositories/ai-config";
import type { EmbeddingStatus } from "../db/repositories/embeddings";
import { EmbeddingsPanel } from "./embeddings-panel";
import { Button } from "./ui/button";
import { Field, Input } from "./ui/field";
import { Select } from "./ui/select";
import { Chip } from "./ui/status-chip";
import { Switch } from "./ui/switch";

type TextField = Exclude<AiField, "mode" | "byok_api_key">;

const MODES = [
  { value: "none", label: "Off: no AI, nothing is sent anywhere" },
  { value: "ollama", label: "Ollama: runs on this computer" },
  { value: "byok", label: "Your own provider: a key you supply" },
];
const SOURCE: Record<AiSource, string> = {
  environment: "From environment",
  overridden: "Overridden here",
  default: "Default",
};
const PROVIDER: Record<ProviderReport["provider"], string> = {
  ollama: "Ollama",
  byok: "Your own provider",
};
const label = "font-mono text-label tracking-widest text-ink-3 uppercase";

type Draft = Record<TextField, string>;
const TEXT_FIELDS: TextField[] = [
  "ollama_base_url",
  "extraction_model",
  "embedding_model",
  "byok_base_url",
  "byok_model",
];

/** Settings → AI: choose a provider, see where each value comes from, and try it. */
export function AiSettings({
  view,
  embeddings,
}: {
  view: AiConfigView;
  embeddings: EmbeddingStatus;
}) {
  const router = useRouter();
  const initial = (field: TextField) => view.fields[field].value ?? "";
  const [mode, setMode] = useState(view.fields.mode.value as string);
  const [draft, setDraft] = useState<Draft>(
    () => Object.fromEntries(TEXT_FIELDS.map((f) => [f, initial(f)])) as Draft,
  );
  const [key, setKey] = useState("");
  const [consent, setConsent] = useState(view.allowCloudPii);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [reports, setReports] = useState<ProviderReport[] | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const changed = TEXT_FIELDS.filter((f) => draft[f] !== initial(f));
  const modeChanged = mode !== view.fields.mode.value;
  const dirty = changed.length > 0 || modeChanged;

  async function run(
    name: string,
    action: () => Promise<{ ok: true } | { ok: false; errors: Record<string, string> }>,
  ) {
    setBusy(name);
    setErrors({});
    const result = await action();
    if (result.ok) {
      setReports(null); // they described the settings as they were
      router.refresh();
    } else setErrors(result.errors);
    setBusy(null);
    return result.ok;
  }

  const save = () =>
    run("save", () =>
      saveAiSettingsAction({
        ...(modeChanged ? { mode } : {}),
        ...Object.fromEntries(changed.map((f) => [f, draft[f]])),
      }),
    );

  async function toggleConsent(next: boolean) {
    setConsent(next);
    if (!(await run("consent", () => setCloudConsentAction(next)))) setConsent(!next);
  }

  async function test() {
    setBusy("test");
    setReports(null);
    setTestError(null);
    const result = await testAiConnectionAction();
    if (result.ok) setReports(result.reports);
    else setTestError(result.error);
    setBusy(null);
  }

  function source(field: AiField, source: AiSource) {
    return (
      <p className="flex flex-wrap items-center gap-x-3 text-caption text-ink-3">
        <span className={label}>{SOURCE[source]}</span>
        {source === "overridden" && (
          <button
            type="button"
            className="cursor-pointer text-caption font-semibold text-ink underline disabled:opacity-50"
            disabled={busy !== null}
            onClick={() => run(`reset:${field}`, () => resetAiFieldAction(field))}
          >
            Reset to default
          </button>
        )}
      </p>
    );
  }

  const text = (field: TextField, name: string, hint?: string) => (
    <Field label={name} hint={hint} error={errors[field]}>
      <Input
        value={draft[field]}
        onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
        autoComplete="off"
        spellCheck={false}
        className="font-mono text-small"
      />
      {source(field, view.fields[field].source)}
    </Field>
  );

  const off = mode === "none";
  return (
    <div className="flex flex-col gap-6">
      <Field label="AI mode" error={errors.mode}>
        <Select options={MODES} value={mode} onValueChange={setMode} />
        {source("mode", view.fields.mode.source)}
      </Field>

      {off ? (
        <p className="text-body text-ink-2">
          The app works fully without AI. Turning it on adds skill suggestions from your resume and
          a fit score for private jobs. Government eligibility never uses AI.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-4">
            <h3 className={label}>Ollama, on this computer</h3>
            {text(
              "ollama_base_url",
              "Address",
              "Inside Docker, localhost is the container: use host.docker.internal instead.",
            )}
            {text("extraction_model", "Model for reading text")}
            {text(
              "embedding_model",
              "Model for matching",
              "Must return 768 values per text. Changing it later means re-embedding everything.",
            )}
          </div>

          {mode === "byok" && (
            <div className="flex flex-col gap-4">
              <h3 className={label}>Your own provider</h3>
              {text("byok_base_url", "Address", "Any OpenAI-compatible endpoint.")}
              {text("byok_model", "Model for reading text")}
              <Field label="API key" error={errors.byok_api_key}>
                <div className="flex flex-wrap gap-2">
                  <Input
                    type="password"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    autoComplete="off"
                    placeholder={
                      view.byokApiKey.set ? "A key is set. Paste to replace it." : "Paste your key"
                    }
                    className="min-w-0 flex-1 font-mono text-small"
                  />
                  <Button
                    loading={busy === "key"}
                    disabled={busy !== null || key.trim() === ""}
                    onClick={async () => {
                      if (await run("key", () => saveByokKeyAction(key))) setKey("");
                    }}
                  >
                    Save key
                  </Button>
                </div>
                <p className="text-caption text-ink-3">
                  <strong>{view.byokApiKey.set ? "Key is set" : "No key yet"}</strong>. It is stored
                  encrypted here, left out of backups, and never shown again.
                </p>
                {source("byok_api_key", view.byokApiKey.source)}
              </Field>
              <Switch checked={consent} onCheckedChange={toggleConsent} disabled={busy !== null}>
                <strong>Allow cloud processing of personal data</strong>
                <span className="block text-small text-ink-2">
                  Off by default. Your profile and resume text are sent to this provider only when
                  this is on. Job descriptions are not personal data and are sent either way. Ollama
                  never sends anything off this computer.
                </span>
              </Switch>
            </div>
          )}
        </>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="accent"
          loading={busy === "save"}
          disabled={!dirty || busy !== null}
          onClick={save}
        >
          Save changes
        </Button>
        {!off && (
          <Button
            loading={busy === "test"}
            disabled={dirty || busy !== null || view.fields.mode.value === "none"}
            onClick={test}
          >
            Test connection
          </Button>
        )}
        {errors.form && (
          <p role="alert" className="text-body font-semibold text-bad">
            {errors.form}
          </p>
        )}
        {!off && dirty && (
          <p className="text-small text-ink-2">Save first: the test uses the saved settings.</p>
        )}
      </div>

      {testError && (
        <p role="alert" className="text-body font-semibold text-bad">
          {testError}
        </p>
      )}
      {embeddings.state !== "off" && (
        <EmbeddingsPanel status={embeddings} cloud={view.fields.mode.value === "byok"} />
      )}

      {reports && !dirty && (
        <div className="flex flex-col gap-4" role="status">
          {reports.map((report) => (
            <div key={report.provider} className="flex flex-col gap-2">
              <h3 className={label}>{PROVIDER[report.provider]}</h3>
              {"setup" in report ? (
                <Result tone="warn" name="Not set up" text={report.setup} />
              ) : (
                <>
                  <Check name="Reading text" result={report.chat} />
                  <Check name="Matching" result={report.embeddings} />
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Check({ name, result }: { name: string; result: CheckResult }) {
  return result.ok ? (
    <Result tone="ok" name={`${name}: works`} text={result.detail} />
  ) : (
    <Result tone="bad" name={`${name}: problem`} text={result.problem} />
  );
}

function Result({ tone, name, text }: { tone: "ok" | "warn" | "bad"; name: string; text: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
      <Chip tone={tone}>{name}</Chip>
      <span className="text-ink-2">{text}</span>
    </p>
  );
}
