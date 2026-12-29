"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { ChipPicker } from "../../../components/ui/chip-picker";
import { Switch } from "../../../components/ui/switch";
import { useToast } from "../../../components/ui/toast";
import { useRefreshWhile, WorkerStalled } from "../../../components/worker-wait";
import {
  runnableSources,
  SCRAPER_SOURCES,
  type ScraperSettings,
  type ScraperSource,
  SOURCE_LABELS,
} from "../../../db/validation";
import { runScraperNowAction, saveScraperAction } from "./actions";

type Props = {
  saved: ScraperSettings;
  /** A run is queued or going. */
  running: boolean;
  /** It has been waiting long enough that the worker is probably not running. */
  stalled: boolean;
  /** When a site's request to wait ends, if it still applies. */
  heldUntil: number | null;
};

const POLL_MS = 3000;

const SOURCE_NOTES: Record<ScraperSource, string> = {
  freejobalert:
    "Indian government jobs. A keyword must be a whole word in the title: add “Nurse” and “Nurses” separately.",
  himalayas:
    "Remote jobs open to people in India. Each keyword is sent to Himalayas as a search and matched there, not only in titles; the 20 newest results are read, so use specific words.",
  technopark:
    "On-site jobs at companies in Technopark, Thiruvananthapuram. The whole list is read here and a keyword must be a whole word in the title or company name, so your keywords are not sent.",
  govtjobsalert:
    "Indian government jobs. Needs no keyword: every open job is added, several hundred the first time.",
};

const queuedText = (sources: ScraperSource[]) =>
  sources.length > 0
    ? `Runs queued: ${sources.map((one) => SOURCE_LABELS[one]).join(", ")}.`
    : undefined;

/** The switch and the keywords. While a run is going the page is refreshed until it has ended. */
export function ScraperForm({ saved, running, stalled, heldUntil }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [enabled, setEnabled] = useState(saved.enabled);
  const [keywords, setKeywords] = useState(saved.keywords);
  const [sources, setSources] = useState(saved.sources);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string>();
  const [runError, setRunError] = useState<string>();

  useRefreshWhile(running, POLL_MS);

  async function save() {
    setSaving(true);
    setError(undefined);
    try {
      const result = await saveScraperAction({ enabled, keywords, sources });
      if (result.ok) {
        toast({ title: "Saved", description: queuedText(result.queued) });
        router.refresh();
      } else {
        setError(result.error);
      }
    } catch {
      setError("The settings could not be saved. Try again.");
    }
    setSaving(false);
  }

  async function checkNow() {
    setStarting(true);
    setRunError(undefined);
    try {
      const result = await runScraperNowAction();
      if (result.ok) {
        toast({ title: "Checking now", description: queuedText(result.queued) });
        router.refresh();
      } else {
        setRunError(result.error);
      }
    } catch {
      setRunError("The run could not be started. Try again.");
    }
    setStarting(false);
  }

  const dirty =
    enabled !== saved.enabled ||
    keywords.join("\n") !== saved.keywords.join("\n") ||
    sources.join("\n") !== saved.sources.join("\n");
  const usable = saved.enabled && runnableSources(saved).length > 0;

  const toggle = (source: ScraperSource, on: boolean) =>
    setSources(SCRAPER_SOURCES.filter((one) => (one === source ? on : sources.includes(one))));

  return (
    <div className="flex flex-col items-start gap-3">
      <Switch checked={enabled} onCheckedChange={setEnabled} disabled={saving}>
        Look for new openings once a day
      </Switch>
      <fieldset className="flex flex-col self-stretch">
        <legend className="mb-1 font-mono text-label tracking-widest text-ink-3 uppercase">
          Look in
        </legend>
        {SCRAPER_SOURCES.map((source) => (
          <Checkbox
            key={source}
            checked={sources.includes(source)}
            disabled={saving}
            onChange={(event) => toggle(source, event.target.checked)}
          >
            <span className="flex flex-col">
              <span className="font-semibold">{SOURCE_LABELS[source]}</span>
              <span className="text-small text-ink-2">{SOURCE_NOTES[source]}</span>
            </span>
          </Checkbox>
        ))}
      </fieldset>
      <ChipPicker
        className="self-stretch"
        label="Keywords"
        options={[]}
        value={keywords}
        onChange={setKeywords}
        allowCreate
        placeholder="Add a keyword…"
        searchPlaceholder="Type a post or an employer"
        emptyText="Type a word or phrase, then choose Add."
        hint="Used by every source selected above except GovtJobsAlert. For Indian government jobs try words like Engineer, Clerk or Developer."
        error={error}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="accent" loading={saving} disabled={!dirty} onClick={save}>
          Save
        </Button>
        <Button
          loading={starting}
          disabled={!usable || dirty || running || heldUntil !== null}
          onClick={checkNow}
        >
          Check now
        </Button>
      </div>
      {heldUntil !== null && (
        <p className="text-small text-ink-2">
          Every place you chose asked us to wait. Check now is available after{" "}
          {new Date(heldUntil).toLocaleString()}.
        </p>
      )}
      {runError && (
        <p role="alert" className="text-body font-semibold wrap-break-word text-bad">
          {runError}
        </p>
      )}
      {dirty && usable && <p className="text-small text-ink-2">Save your changes to check now.</p>}
      {running && (
        <p role="status" className="text-small text-ink-2">
          Looking for openings. This can take up to ten minutes.
        </p>
      )}
      {stalled && <WorkerStalled purpose="run" />}
    </div>
  );
}
