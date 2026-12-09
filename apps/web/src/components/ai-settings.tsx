"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { isThisComputer, serverOf } from "../ai/address";
import { type CheckResult, missingModelNotice, type ProviderReport } from "../ai/connection-test";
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
import { useToast } from "./ui/toast";

type TextField = Exclude<AiField, "mode" | "byok_api_key" | "text_provider">;

const SOURCE: Record<AiSource, string> = {
  overridden: "Overridden here",
  default: "Default",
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
  const toast = useToast();
  const initial = (field: TextField) => view.fields[field].value ?? "";
  const [mode, setMode] = useState(view.fields.mode.value as string);
  const [draft, setDraft] = useState<Draft>(
    () => Object.fromEntries(TEXT_FIELDS.map((f) => [f, initial(f)])) as Draft,
  );
  const [textProvider, setTextProvider] = useState(view.fields.text_provider.value as string);
  const [key, setKey] = useState("");
  const [consent, setConsent] = useState(view.allowCloudPii);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [reports, setReports] = useState<ProviderReport[] | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const changed = TEXT_FIELDS.filter((f) => draft[f] !== initial(f));
  const modeChanged = mode !== view.fields.mode.value;
  const readerChanged = textProvider !== view.fields.text_provider.value;
  const dirty = changed.length > 0 || modeChanged || readerChanged;

  const ollamaHere = isThisComputer(initial("ollama_base_url"));
  const where = ollamaHere ? "on this computer" : "on another computer";
  const modes = [
    { value: "none", label: "Off: no AI, nothing is sent anywhere" },
    { value: "ollama", label: `Ollama: runs ${where}` },
    { value: "byok", label: "Your own provider: a key you supply" },
  ];
  const providers: Record<ProviderReport["provider"], string> = {
    ollama: `Ollama, ${where}`,
    byok: "Your own provider",
  };

  // What saving a changed address will drop, mirroring `changeOverrides` in the repository.
  const moved = (field: "byok_base_url" | "ollama_base_url") =>
    changed.includes(field) &&
    (initial(field) === "" || serverOf(draft[field]) !== serverOf(initial(field)));
  const addressDirty = changed.includes("byok_base_url") || changed.includes("ollama_base_url");
  const losesKey = moved("byok_base_url") && initial("byok_base_url") !== "" && view.byokApiKey.set;
  const losesConsent =
    view.allowCloudPii &&
    (moved("byok_base_url") ||
      (moved("ollama_base_url") && !isThisComputer(draft.ollama_base_url)));
  const losses = [
    losesConsent && "turns off consent for personal data",
    losesKey && "deletes the saved API key",
  ].filter(Boolean);

  async function run(
    name: string,
    done: string,
    action: () => Promise<{ ok: true } | { ok: false; errors: Record<string, string> }>,
  ) {
    setBusy(name);
    setErrors({});
    const result = await action();
    if (result.ok) {
      setReports(null); // they described the settings as they were
      toast({ title: done });
      router.refresh();
    } else setErrors(result.errors);
    setBusy(null);
    return result.ok;
  }

  const save = () =>
    run("save", "Saved", () =>
      saveAiSettingsAction({
        ...(modeChanged ? { mode } : {}),
        ...(readerChanged ? { text_provider: textProvider } : {}),
        ...Object.fromEntries(changed.map((f) => [f, draft[f]])),
      }),
    );

  async function toggleConsent(next: boolean) {
    setConsent(next);
    if (
      !(await run("consent", next ? "Consent given" : "Consent withdrawn", () =>
        setCloudConsentAction(next),
      ))
    )
      setConsent(!next);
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
            onClick={() =>
              run(`reset:${field}`, "Reset to default", () => resetAiFieldAction(field))
            }
          >
            Reset to default
          </button>
        )}
      </p>
    );
  }

  const text = (field: TextField, name: string, hint?: string, placeholder?: string) => (
    <Field label={name} hint={hint} error={errors[field]}>
      <Input
        value={draft[field]}
        onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        className="font-mono text-small"
      />
      {source(field, view.fields[field].source)}
    </Field>
  );

  const off = mode === "none";
  // The choice only means something when both are in play, so it waits until the provider is set up.
  const providerReady = Boolean(
    view.fields.byok_base_url.value && view.fields.byok_model.value && view.byokApiKey.set,
  );
  const own = mode === "byok";
  const outside = [
    (own || view.fields.byok_base_url.value) && "your provider",
    !ollamaHere && "the computer running Ollama",
  ]
    .filter(Boolean)
    .join(" and ");
  const consentSwitch = (
    <Switch
      checked={consent}
      onCheckedChange={toggleConsent}
      disabled={busy !== null || addressDirty}
    >
      <strong>Allow sending personal data off this computer</strong>
      <span className="block text-small text-ink-2">
        Off by default. Your profile and resume text go to {outside} only when this is on. Job
        descriptions are not personal data and are sent either way.
        {addressDirty && " Save the address change first."}
      </span>
    </Switch>
  );
  // One field serves both modes, so it is shown in whichever block is open.
  const matching = text(
    "embedding_model",
    "Model for matching",
    "Must return exactly 768 values per text: Test connection checks it. Changing it later means re-embedding everything.",
  );
  return (
    <div className="flex flex-col gap-6">
      <Field label="AI mode" error={errors.mode}>
        <Select options={modes} value={mode} onValueChange={setMode} />
        {source("mode", view.fields.mode.source)}
      </Field>

      {off && (
        <p className="text-body text-ink-2">
          The app works fully without AI. Turning it on adds skill suggestions from your resume and
          a fit score for private jobs. Government eligibility never uses AI.
        </p>
      )}

      {mode === "ollama" && (
        <div className="flex flex-col gap-4">
          <h2 className={label}>Ollama, {where}</h2>
          <p className="text-small text-ink-2">
            {ollamaHere
              ? "Runs the models on this computer. Nothing is sent anywhere. Ollama must be installed, with the two models below pulled."
              : "The address below is another computer. Job descriptions are sent to it; your profile and resume only if you allow it below. Ollama must be running there, with the two models below pulled."}
          </p>
          {text(
            "ollama_base_url",
            "Address",
            "Inside Docker, localhost is the container: use host.docker.internal instead.",
          )}
          {text("extraction_model", "Model for reading text")}
          {matching}
          {!ollamaHere && consentSwitch}
        </div>
      )}

      {own && (
        <div className="flex flex-col gap-4">
          <h2 className={label}>Your own provider</h2>
          <p className="text-small text-ink-2">
            Sends job descriptions to the provider you choose, with your own key. Your profile and
            resume are sent only if you allow it below.
          </p>
          {text(
            "byok_base_url",
            "Address",
            "Any OpenAI-compatible endpoint. For Google AI Studio: https://generativelanguage.googleapis.com/v1beta/openai/. Moving to another server, or resetting, deletes the saved key.",
            "https://api.openai.com/v1",
          )}
          {text("byok_model", "Model for reading text")}
          {matching}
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
                disabled={busy !== null || key.trim() === "" || changed.includes("byok_base_url")}
                onClick={async () => {
                  if (await run("key", "Key saved", () => saveByokKeyAction(key))) setKey("");
                }}
              >
                Save key
              </Button>
            </div>
            <p className="text-caption text-ink-3">
              <strong>{view.byokApiKey.set ? "Key is set" : "No key yet"}</strong>. It is stored
              encrypted here, left out of backups, and never shown again.
              {changed.includes("byok_base_url") && " Save the new address first, then paste it."}
            </p>
            {source("byok_api_key", view.byokApiKey.source)}
          </Field>
          {consentSwitch}
          {providerReady && (
            <div className="flex flex-col gap-4 border-t border-line pt-4">
              <h2 className={label}>If you also use Ollama {where}</h2>
              <Field label="Read text first with" error={errors.text_provider}>
                <Select
                  options={[
                    {
                      value: "byok",
                      label: `Your provider: ${view.fields.byok_model.value}`,
                    },
                    {
                      value: "ollama",
                      label: `Ollama ${where}: ${draft.extraction_model}`,
                    },
                  ]}
                  value={textProvider}
                  onValueChange={setTextProvider}
                />
                <p className="text-caption text-ink-3">
                  {readerHint(textProvider, consent, ollamaHere)}
                </p>
                {source("text_provider", view.fields.text_provider.source)}
              </Field>
              {textProvider === "ollama" &&
                text(
                  "extraction_model",
                  "Ollama's model for reading text",
                  "Ollama's address is set when the mode is Ollama. Matching is always tried on Ollama first.",
                )}
            </div>
          )}
        </div>
      )}

      {losses.length > 0 && (
        <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
          <Chip tone="warn">Before you save</Chip>
          <span>Saving this address {losses.join(" and ")}.</span>
        </p>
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
      {reports && !dirty && (
        <div className="flex flex-col gap-4" role="status">
          {reports.map((report) => (
            <div key={report.provider} className="flex flex-col gap-2">
              <h2 className={label}>{providers[report.provider]}</h2>
              {"setup" in report ? (
                <Result tone="warn" name="Not set up" text={report.setup} />
              ) : (
                <>
                  <Check name="Reading text" result={report.chat} />
                  {report.ollamaReading && (
                    <Check name="Ollama, reading text" result={report.ollamaReading} />
                  )}
                  {!report.embeddings.ok && report.ollamaMatching ? (
                    <MissingModel
                      model={draft.embedding_model}
                      ollama={report.ollamaMatching}
                      where={where}
                    />
                  ) : (
                    <Check name="Matching" result={report.embeddings} />
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {embeddings.state !== "off" && (
        <EmbeddingsPanel
          status={embeddings}
          cloud={view.fields.mode.value === "byok"}
          ollamaWhere={where}
        />
      )}
    </div>
  );
}

/** What the choice means right now, said from the saved settings and the consent switch. */
function readerHint(textProvider: string, consent: boolean, ollamaHere: boolean) {
  const ollama = ollamaHere ? "Ollama on this computer" : "Ollama on another computer";
  const first = textProvider === "ollama" ? ollama : "your provider";
  if (!consent && !ollamaHere) {
    return `Job descriptions are read by ${first}. Your resume waits: neither is on this computer, and sending personal data off it is not allowed.`;
  }
  if (textProvider === "ollama") {
    return `Job descriptions and your resume are read by ${ollama}. Your provider is tried only if Ollama is not running or lacks the model.`;
  }
  return consent
    ? `Job descriptions and your resume are read by your provider. If it fails, ${ollama} is tried.`
    : "Job descriptions are read by your provider. Your resume is read by Ollama on this computer, because sending personal data off it is not allowed: it waits if Ollama is not running.";
}

function Check({ name, result }: { name: string; result: CheckResult }) {
  return result.ok ? (
    <Result tone="ok" name={`${name}: works`} text={result.detail} />
  ) : (
    <Result tone="bad" name={`${name}: problem`} text={result.problem} />
  );
}

/** Your own provider lacks the embedding model: say whether Ollama can serve it. */
function MissingModel(props: { model: string; ollama: CheckResult; where: string }) {
  const notice = missingModelNotice(props.model, props.ollama, props.where);
  return <Result tone={notice.tone} name={notice.name} text={notice.text} />;
}

function Result({ tone, name, text }: { tone: "ok" | "warn" | "bad"; name: string; text: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
      <Chip tone={tone}>{name}</Chip>
      <span className="text-ink-2">{text}</span>
    </p>
  );
}
