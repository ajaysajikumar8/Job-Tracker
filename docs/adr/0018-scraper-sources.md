# 18. Scraper Sources: A Choice of Places, and Himalayas as the Second

Date: 2026-12-09

## Status

Accepted (2026-12-09): the user asked for a second source and a way to choose among them. It supersedes two statements of ADR 0014: that there is one source, and (2026-12-06 amendment) that there is no "run now" button, which ADR 0013's amendment of 2026-12-09 already contradicts.

## Context

FreeJobAlert lists Indian government jobs. The first real keywords the user entered (React, Vue, Software Engineer) are private-sector terms, and no title in the two-to-three-day sitemap held any of them. ADR 0014 said a second source would be the reason to add per-source state. A search of 2026-12-09 found no official feed for government jobs, and the private aggregators and job boards either have no feed or forbid automated access. Of the free, documented APIs, Himalayas has the clearest terms.

Read on 2026-12-09, not as a legal opinion: Himalayas' terms (clause 113 and 30A), its API README and its robots.txt. Its API may be used "in personal and commercial integrations", needs no key and publishes no numeric limit for keyless use. It asks for a visible credit with a link to the job, the supplied `applicationLink` for every Apply, jobs shown only on one's own sites and apps, caching, and removal of expired jobs. Its robots.txt disallows `page=` on `/jobs` paths, which a test with this project's own robots reader showed also blocks `/jobs/api/search?…&page=2`; page 1 is allowed.

## Decision

1. **Sources are a list in the `scraper` setting:** `sources: ("freejobalert" | "himalayas")[]`. A value saved before sources existed reads as FreeJobAlert alone, so nothing migrates. Himalayas is off until chosen. The scraper counts as on only with the switch, a keyword and at least one source.
2. **Keywords are shared by every source.** A keyword that suits one source and not another returns nothing there, which costs a request and no more.
3. **State is per source.** Each source has its own run record, so the daily limit, back-off and a site's request to wait (ADR 0013) hold for that source alone. FreeJobAlert's record keeps `scraper_run`; another source's is `scraper_run_<source>`, and both are install-specific, outside backups. Each has its own queued task; FreeJobAlert's dedupe key is unchanged, and a queued task with no `source` is FreeJobAlert's. The worker's hourly check queues each selected source that is due.
4. **"Check now" runs every selected source.** One that is under a site's request to wait is skipped, and the button is disabled only when all of them are.
5. **Himalayas, in `scraper/himalayas.ts`:**
   - One request a keyword: `/jobs/api/search?q=<keyword>&country=IN&sort=recent`, page 1 only, so the 20 newest. The site does the matching, so it also finds a keyword named only in a description.
   - `country=IN` also returns worldwide jobs. It is this app's own assumption that the user lives in India, as the rest of the product does.
   - Unlike FreeJobAlert, where keywords are matched on this computer, **Himalayas is sent every keyword** in the request. The Settings note and the README say so.
   - The reply is checked with Zod; an entry that cannot be read is counted and skipped; a reply that is not a job list fails the run ("the site may have changed"). A run with no jobs is not a failure: unlike FreeJobAlert's sitemap, a keyword that no job names is an ordinary day.
   - Kept: title, company, the short `excerpt` (600 characters at most), work model `remote`, sector `PRIVATE`, the last day listed (`expiryDate`) as the last date. Never the HTML `description`.
   - The stored address is `applicationLink`, accepted only as an `https://himalayas.app/companies/…` address. The comparison form drops its `utm_source`, so it equals the job's `guid`.
   - Credit: the Backlog already shows each item's source as a link to its page, and the job page shows the address, so a Himalayas job is identified and linked without new screens.
6. Everything else of ADR 0013 and 0014 applies to each source: robots.txt, the user agent, 5 seconds between requests, 50 requests and 10 minutes a run, scraped items rejected once their last date has passed.

## Consequences

- Himalayas holds remote jobs only. It does not fill the gap of on-site private jobs in India.
- Only 20 results are read for a keyword. A broad word on a busy day can push older jobs off the page before the next daily run. A test search of "react" for India spanned about five days, so a specific keyword is safe and a very broad one may not be.
- Himalayas states no numeric limit for keyless use. A run makes at most one request a keyword, 5 seconds apart, within the 50-request cap; an HTTP 429 or a `Retry-After` stops it as for any source.
- A job the user accepted stays in the tracker after Himalayas lists it as expired. Waiting items are rejected at their last date, but the terms' "remove jobs once they expire" is not applied to accepted ones. The user accepted the posting as their own record.
- Himalayas may change its terms or reply on notice. A changed reply shows as a failed run.
- Adzuna was not added: its India support is not shown in its documentation, and its free key is described as for evaluation. It is the candidate if on-site private jobs are wanted.

## Amendment (2026-12-09): Technopark as the third source

Added at the user's request: the job list at `https://technopark.in/job-search`, which is on-site private jobs at companies in Technopark, Thiruvananthapuram.

**What was found (a few requests under ADR 0013's rules; not a legal opinion).** The page holds no jobs in its HTML. Its script asks `GET /api/paginated-jobs?page=N&search=&type=` and gets a Laravel paginator: 20 jobs a page, 314 jobs on 16 pages that day, each with an id, title, company, posted and closing dates and any walk-in date and hours. The reply is JSON without an `Accept` header. It sends `X-RateLimit-Limit: 60` a minute, and the run asks for about 12. robots.txt disallows only `/cgi-bin/`. Read on 2026-12-09: the privacy and cookie policy, the space-sharing policy and the "IT Policies" page (Kerala's state IT policy framework, not terms for the website). None mentions automated access, scraping, crawling or copying, and no terms-of-use page is linked from the site. There is no job feed (the footer's `rss_link` is the blogs) and the sitemap lists no job. The list holds open jobs only: the oldest on its last page still had a closing date ahead. The address is the site's own front end, not a published API, so it can change without notice.

**Decision.**
- **The whole list is read and matched here.** A run asks for each page in turn, and keeps a job when a keyword is a whole word in its title or company name. **No keyword is sent to the site**, unlike Himalayas. The cost is that a word named only in a job's description is not found, which is judged small because the titles are descriptive. The alternative, sending each keyword as `search=`, was weighed and not chosen.
- **Requests:** about 16 a run, 5 seconds apart, so about 80 seconds. The 50-request cap of ADR 0013 holds the list to about 1,000 jobs; past that a run ends normally, and the jobs on the pages it did not reach are not read, because every run starts again at page 1.
- **Kept:** title, company, the closing date as the last date, work model `onsite`, sector `PRIVATE`, and a one-line description with a walk-in drive's day and hours and the place. The stored address is the job's own page, `/job-details/<id>`, which is public. A job's contact email is on that page, not in the list, and is never read.
- **Reading:** the reply is checked with Zod. An entry that cannot be read is counted and skipped, and a reply that is not a job list fails the run ("the site may have changed"). A page that cannot be fetched ends the run after keeping the jobs of the pages before it, and the failed page shows as unreadable in the status. A run with no matching job is not a failure, but a list with no job at all is: unlike a Himalayas search, an empty list means the front end changed.
- **Off until chosen,** like Himalayas.

**Consequences.** It covers one place, so it widens the search only for jobs in Technopark. A changed front end shows as a failed run. The status line's "posts listed" counts every job on the list, and "matched" those with a keyword.

## Amendment (2026-12-09): what the page says about a run, and one worker

A first real use showed three faults, all fixed without a new field or table.
- **A run in progress read "No run yet",** because the page read only the record a run writes when it ends. It now also reads each source's latest task (found by its dedupe key; FreeJobAlert's is still `scrape_source`) and shows "Running", "Queued", "Queued, after <source>" or "Waiting for the worker". The last is shown only when nothing is running and the task has waited over 20 seconds: before, the newest queued task was the one examined while the worker, taking the oldest first, was busy with another source, so the warning could show for the whole of a long run.
- **A source is not queued while one of its runs is queued or going.** Save and Check now used to add a second run, which visited the site twice. Both now name the sources they queued.
- **A run the user asked for that does not happen ends with the reason** (off, source no longer selected, the site asked us to wait) as a failed task, shown in the source's row. An automatic run that was merely not due still ends quietly. A failed task's error is shown once when the run record does not already hold it.
- **One worker per data folder.** The heartbeat file now holds the worker's pid, and a worker that finds another alive and beating on the same folder exits with a message. A stale worker left running from an earlier session had taken a Technopark task, could not read the new settings and ended it as done without a run.


## Amendment (2026-12-29): GovtJobsAlert, a source without keywords

Added at the user's request: they want every open government job, because they cannot guess which words a notice will use. This changes decision 2: GovtJobsAlert uses no keywords, and the scraper counts as on when at least one selected source can run (`runnableSources`). The other sources still need a keyword.

**What was found (a few requests; not a legal opinion).** The site is WordPress. `/wp-json/wp/v2/posts` answers without a key and robots.txt allows `/wp-json/`. Each post carries `meta` fields: `post_type` ("Job Post", "Result" and so on), `last_date` (`dd/mm/yyyy`), `vacancy`, `government` (Central or State), `state_name`, qualification and a short title. 650 jobs were open, the number the site's own list showed. The terms forbid "reproduction, distribution, or republication" without written permission and say nothing seen about automated access.

**Decision.**
- **Read through the API,** 100 posts a request, filtered by `modified_after`. A full read goes back 60 days (about 25 requests; 647 of the 650 open jobs had changed within that); after a complete run only what changed is read, with two days to spare.
- **Only facts are kept:** headings, dates, counts, place and qualification, and the link. The article text is never requested.
- **Every item is Government.** The employer is the heading up to "Recruitment"; a heading without it leaves the employer blank. It often carries part of the post name too ("JKSSB Constable"), so it needs checking before Accept.
- **Off until chosen.** It is not part of the hosted demo, which fetches nothing.

**Consequences.** The Backlog gets several hundred items on the first run, and it filters and runs the duplicate check in memory. Rows without an employer are never flagged as duplicates, and an employer guessed from a heading may not match FreeJobAlert's. The `meta` fields are undocumented and can change. An open job not changed in 60 days is missed, and a run after a failed one reads the whole window again. A run whose jobs mostly lack a readable date fails before storing that page.
