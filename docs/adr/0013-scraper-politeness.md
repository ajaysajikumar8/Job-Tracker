# 13. Scraping Politely: What an Adapter May Fetch, How Often, and What It Keeps

Date: 2026-12-05

## Status

Accepted (2026-12-05): the user approved the limits and chose a generic user agent.

## Context

ADR 0006 gives each curated site its own adapter, and every installation scrapes only for itself. The sites owe us nothing, and the repository is public, so what the code does by default is what every copy does. This record is an engineering policy, not a legal opinion.

## Decision

**What to fetch**
- A site's feed or sitemap where it has one, in preference to crawling its list pages.
- Only the hosts registered for the source; no redirect off them, no private addresses, no address typed by a user.
- Never: a browser's user agent, rotating proxies, CAPTCHA solving, or pages behind a login.

**How often**
- At most one run per source per day.
- One request at a time to a host, at least 5 seconds apart.
- At most 50 requests in a run; 30 seconds and 5 MB for one response.
- `Retry-After` is honoured. A network or server error is retried at most twice, waiting longer each time. A second 403 or 429 ends the run.
- A source that keeps failing is tried less often.
- Each source has its own off switch.

**robots.txt** (RFC 9309)
- Our product token's group applies, else the `*` group; with neither, no rules apply.
- Read at the start of a run and kept for no more than 24 hours.
- A 4xx answer means there are no rules. A server error or no answer means nothing may be fetched in that run.

**User agent:** `JobTrackerBot/1.0`, and `JobTrackerBot` as the product token for robots.txt. It carries no repository address or contact detail: either would name the owner's account in every request. The price is that a site owner cannot reach us and can only block the name.

**What is kept**
- Only the candidate fields, for the user's own use, with the address of the page they came from. Nothing scraped is published or shared.
- Test fixtures in the repository keep a page's structure with invented text. A saved copy of a real article is never committed. This replaces the plan's "saved HTML fixtures" where that meant real pages.

**Before each adapter** the site's robots.txt and terms are read and the date recorded here. A site whose terms forbid automated access gets no adapter.

## First review of the candidate sites (2026-12-05)

Read once: robots.txt, the policy or terms page, and the feed. Neither page read was found to mention automated access; other pages may exist.

| | FreeJobAlert | SarkariResult |
|:--|:---|:---|
| robots.txt | Everyone may fetch, except `/api/`, `/home` and some query strings | Names only Google's crawlers and has no `*` group, so by RFC 9309 no rule applies to us |
| Policy or terms | Others may quote a few sentences with a link and credit; a full article is not to be published without permission | A disclaimer of accuracy and protection of the name and logo |
| Feed | About 100 entries: title, link and a short summary that can include the last date. Mixes in answer keys and other news | 10 entries: title and link only |

For SarkariResult, use the feed only: its robots.txt shows no intent to welcome other crawlers. With titles and links alone it gives no last date, which limits what that adapter is worth.

## Consequences

- A first run is slow by design: 50 requests take at least four minutes, inside the 10-minute limit of ADR 0012.
- A daily run can miss entries on a busy day if a feed only holds the latest few.
- A site can change its rules at any time; robots.txt is checked on every run, terms only when someone looks.

## Amendment (2026-12-05): FreeJobAlert's sitemap and articles

Read before the adapter: the news sitemap listed in robots.txt, and three articles under `/articles/`, which robots.txt allows. The adapter uses the sitemap and the articles that match (ADR 0014), and keeps a page's short summary, never the article text.

## Amendment (2026-12-06): a site that could not be reached

When nothing answered at all in a run (no response, not an error status), which usually means this computer is offline, the next run may start after 3 hours instead of the next day, and the back-off is not lengthened. The fourth such run in a row is treated as a failing source again, because a site that drops our connections looks the same: from then on the usual daily rule and back-off apply. Such a run makes at most three requests.

## Amendment (2026-12-06): how much of robots.txt is read

Only the first 500 KiB, ending at a whole line, is parsed, the least RFC 9309 (section 2.5) allows. Parsing all of a crafted 5 MB file would stall the worker.

## Amendment (2026-12-09): a run the user asks for

"At most one run per source per day" now means one *automatic* run. Settings has a "Check now" button that queues a run at any time, with no waiting period after the last one. Nothing else loosens: a run still makes at most 50 requests, 5 seconds apart, reads robots.txt, and stops on a repeated 403 or 429. A site's request to wait (`holdUntil`) also still applies: the button is disabled until it ends. A manual run counts toward the back-off like any other. It is refused while another run is queued or going.

## Amendment (2026-12-09): more than one source

Every limit above now applies to each source on its own: its own daily run, back-off, request of the site to wait, and 50 requests. Himalayas (ADR 0018) is read through its public API, with the same user agent. Its robots.txt disallows `page=` on `/jobs` paths, including `/jobs/api/search?…&page=2`, so only the first page of a search is requested. Technopark's robots.txt (disallowing only `/cgi-bin/`) and its policy pages were read on the same date (ADR 0018, amendment).

