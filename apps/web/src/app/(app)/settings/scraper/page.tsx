import { loadScraper } from "../../../../db/repositories/bound";
import { anyActive, isScraperOn, isStalled } from "../../../../db/repositories/scraper";
import { LoadError } from "../load-error";
import { ScraperForm } from "../scraper-form";
import { ScraperRuns } from "../scraper-status";
import { SettingsPage } from "../settings-page";

export const metadata = { title: "Job scraper · Settings · Job Application Tracker" };

export default function ScraperPage() {
  return (
    <SettingsPage
      title="Job scraper"
      description="Finds openings that match your keywords and puts them in the Backlog."
      demoNote="The demo fetches nothing."
    >
      <Scraper />
    </SettingsPage>
  );
}

async function Scraper() {
  let scraper: Awaited<ReturnType<typeof loadScraper>>;
  try {
    scraper = await loadScraper();
  } catch {
    return <LoadError>The scraper's settings could not be read.</LoadError>;
  }
  const {
    settings = { enabled: false, keywords: [], sources: ["freejobalert"] },
    runs,
    latest,
    heldUntil,
  } = scraper;
  const now = Date.now();
  return (
    <div className="flex flex-col gap-6 [&>*+*]:border-t [&>*+*]:border-line [&>*+*]:pt-6">
      <p className="text-body text-ink-2">
        Once a day, or when you choose Check now, this computer looks in the places you choose
        below. A found item you leave waiting is rejected once its last date has passed, or after 60
        days if it has none.
      </p>
      <ScraperForm
        key={JSON.stringify(settings)}
        saved={settings}
        running={anyActive(latest)}
        heldUntil={heldUntil}
        // Only a run nobody has taken up points to a missing worker: a run itself takes minutes.
        stalled={isStalled(latest, now)}
      />
      <ScraperRuns
        runs={runs}
        latest={latest}
        on={isScraperOn(scraper.settings)}
        keywords={settings.keywords}
        now={now}
      />
    </div>
  );
}
