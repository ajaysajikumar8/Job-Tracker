# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Set up

You need Node.js 22.12 or newer and pnpm 10.

```bash
pnpm install
pnpm keygen   # a local key in .env.local; never commit it
pnpm dev
```

## Before you open a pull request

- Open an issue first for anything large, so we can agree on the approach.
- Branch from `main` and keep one change per pull request.
- Use [Conventional Commits](https://www.conventionalcommits.org/), such as `fix(scraper): …`.
- Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build && pnpm e2e` (needs Google Chrome). CI runs the same.
- Never put real personal data, keys or a real database in an issue, a test or a screenshot.

## Good places to start

- **A syllabus template:** one JSON file in `apps/web/src/syllabus/templates/`, listed in `syllabus/templates.ts`, with topic names from the official syllabus and its link in `sourceUrl`.
- **A job source:** `apps/web/src/scraper/`, within the rules in `docs/adr/0013-scraper-politeness.md` and `0018-scraper-sources.md`.
- **A site reader for the clipper:** `apps/extension/src/extract/`, with a fixture page you wrote yourself.

## Ground rules

- `apps/web/src/eligibility/` never imports from the AI layer. Missing data is "needs info", never a pass.
- Every feature works with AI off.
- UI follows `docs/DESIGN.md`. Major technical choices get an ADR in `docs/adr/`.

Contributions are accepted under the [AGPL-3.0 licence](LICENSE).
