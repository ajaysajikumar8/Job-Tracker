# 14. Scrapers Run in the TypeScript Worker, Starting With One Source

Date: 2026-12-05

## Status

Accepted (2026-12-05). Supersedes ADR 0012 and decision D1 of `docs/PHASE-2-PLAN.md`.

## Context

ADR 0012 asked, before P2-M3, whether feed adapters need Python at all. A look at FreeJobAlert on 2026-12-05 (a few requests under ADR 0013; two or three days of posts) found:

- The news feed held the latest 100 posts, about 8 hours' worth, and ignored paging. The news sitemap held 412 posts over about 46 hours, with title, address and date only.
- A full weekday had 276 posts, about three quarters of them openings by their titles. Reviewing that unfiltered is not practical, and the duplicate check compares pending items with each other.
- Each of three article pages opened carried a schema.org `JobPosting` block with the organisation, the last date and the location.

Nothing here needs Python. Its advantage is reading PDF tables, which is Phase 3.

## Decision

- **Adapters are TypeScript in the Node worker.** There is no `services/ingest`, `uv` or Python in Phase 2. What ADR 0012 required of a run still holds: one writer through `ingestToBacklog`, every item validated with Zod, a hard limit of 10 minutes or less and a stop when the worker shuts down.
- **One source, FreeJobAlert.** A run reads the news sitemap, keeps the titles that match keywords the user typed, and opens only those articles whose address is not already known. The item's fields come from the page's `JobPosting` block and its description from the page's short summary, never the article text (ADR 0013); a page without a block is skipped and counted. ADR 0013's limits apply unchanged.
- **Off until set up.** Without keywords and an explicit switch, nothing is fetched.
- **No page parser.** The `JobPosting` block is JSON.
- **Reading the sitemap.** Whatever reads it must not expand DTD entities. The sitemap is flat, so a small reader of our own takes its few fields and refuses a file with a DTD. `fast-xml-parser` 5.12.1 also passed tries with hostile files but brings seven further packages.
- **Settings, not a table.** The keywords and the switch are one setting that a backup carries; run state is another that belongs to the installation. There is no `scraper_sources` table, which ADR 0006 and the PRD described; a second source would be the reason to add it.
- **Corrections are not followed.** An address already taken is not opened again.
- **An opening without a last date is kept.** It matched a keyword.

## Consequences

- One toolchain, for setup, CI and any Docker image.
- A third party's content is now parsed in the process that holds `RECOVERY_KEY`. ADR 0012's separate process only guarded against accidents.
- A title that does not contain a keyword is missed. Filtering by place alone would miss much: 21 of 73 openings in the feed named a state.
- The sitemap reached back about two days. Posts are lost if the app is off longer.
- The sitemap has no modification date, so a later change, such as an extended last date, is not noticed. The user checks the official notice.
- Python returns, if at all, with Phase 3's PDF work and its own ADR.

## Amendment (2026-12-05): what the readers settled

- Only an article whose title calls to apply ("Apply Online", "Apply Offline", "Apply for", "Walkin") is opened, before the keywords are applied: results, admit cards and answer keys are passed over. In the sample, 304 of 412 titles did. If the site words its titles differently, a run finds nothing, which the breakage warning has to catch.
- The posting's identifier is the site's own article number, not the notification's, so no reference is stored. Its time of day was always the end of the day, so only the date is kept.
- The stored title drops "Recruitment 20xx" and a leading employer name or short form that the page itself gives. On the sample this brought one of three scraped jobs into line with the same post typed plainly, and added no false duplicate among 72 openings from the feed; a title that abbreviates the employer another way is still missed.

## Amendment (2026-12-05): how a run behaves

- **Once a day** means a new calendar day and at least 20 hours since the last finished run, checked by the run itself, whoever asks for it. After repeated failures it waits one more day each time, up to three, and always at least as long as a `Retry-After` asked.
- **The fetcher does all retrying.** A failed run ends its task. A run that the app's closing interrupts records nothing and is queued again; it starts over, and articles already taken are not reopened. After a crash the runner's stale-task recovery does the same, at most five times.
- **Time limit:** no request starts unless it could still end within 10 minutes. A run that reaches this or the 50 requests ends normally and the rest waits for the next one.
- **Private addresses:** every request goes to one fixed https host, redirects included. A name pointed at a private address would fail the certificate check, so addresses are not inspected.
- **Closed openings** are skipped on every run, not only the first. A page opened and not taken (closed, or without a `JobPosting`) is not remembered, so it can be opened again while the sitemap still lists it.
- robots.txt is read at the start of each run and not kept longer.

## Amendment (2026-12-06): settings, schedule and breakage

- The worker queues a due run when it starts and then hourly; saving the settings does so at once. There is no "run now" button: under the once-a-day rule it would mostly refuse.
- A run that goes through still fails when the sitemap lists no article, when 20 or more posts include no opening, or when most of at least 3 opened articles cannot be read. What matched or was added is never the test.
- The dashboard warns after any failed run while the scraper is on. Warnings from retries while unreachable share one dismissal until a run succeeds.

## Amendment (2026-12-06): Backlog cleanup

- The worker cleans the Backlog when it starts and then hourly, not on the 03:00 hook, which a sleeping laptop misses.
- A waiting item the scraper found is rejected once its last date has passed, or 60 days after it arrived when it has none. Rejected records untouched for 180 days are deleted, whichever way they arrived.
- Clipped items are never rejected automatically, and clipping an item the scraper found makes it a clipped one.

## Amendment (2026-12-09): more than one source

ADR 0018 supersedes two statements above: that there is one source, and, in the 2026-12-06 amendment, that there is no "run now" button (see the ADR 0013 amendment of the same date). The rest still describes FreeJobAlert's adapter.

