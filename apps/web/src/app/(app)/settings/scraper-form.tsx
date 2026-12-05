"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { ChipPicker } from "../../../components/ui/chip-picker";
import { Switch } from "../../../components/ui/switch";
import { useToast } from "../../../components/ui/toast";
import { useRefreshWhile, WorkerStalled } from "../../../components/worker-wait";
import type { ScraperSettings } from "../../../db/validation";
import { saveScraperAction } from "./actions";

type Props = {
  saved: ScraperSettings;
  /** A run is queued or going. */
  running: boolean;
  /** It has been waiting long enough that the worker is probably not running. */
  stalled: boolean;
};

const POLL_MS = 3000;

/** The switch and the keywords. While a run is going the page is refreshed until it has ended. */
export function ScraperForm({ saved, running, stalled }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [enabled, setEnabled] = useState(saved.enabled);
  const [keywords, setKeywords] = useState(saved.keywords);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useRefreshWhile(running, POLL_MS);

  async function save() {
    setSaving(true);
    setError(undefined);
    try {
      const result = await saveScraperAction({ enabled, keywords });
      if (result.ok) {
        toast({
          title: "Saved",
          description: result.queued ? "A run has been queued." : undefined,
        });
        router.refresh();
      } else {
        setError(result.error);
      }
    } catch {
      setError("The settings could not be saved. Try again.");
    }
    setSaving(false);
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <Switch checked={enabled} onCheckedChange={setEnabled} disabled={saving}>
        Look for new openings once a day
      </Switch>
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
        hint="Matched as whole words in titles only: add “Nurse” and “Nurses” separately. A place named just inside an article is not seen."
        error={error}
      />
      <Button variant="accent" loading={saving} onClick={save}>
        Save
      </Button>
      {running && (
        <p role="status" className="text-small text-ink-2">
          Looking for openings. This can take up to ten minutes.
        </p>
      )}
      {stalled && <WorkerStalled purpose="run" />}
    </div>
  );
}
