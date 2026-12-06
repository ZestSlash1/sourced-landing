# Contributing to Sourced

Thanks for your interest. Sourced is a small project, so the process is light.

## Ways to help

- **Add a source.** Pollers live in `lib/ingest/pollers`. Keyless public APIs are the easiest to add and review. Register new sources in `lib/ingest/poller-sources.ts` and `lib/ingest/poller-registry.ts`.
- **Improve signal quality.** Better classifier prompts and noise filters (`lib/ingest/noise-filters.ts`) mean fewer junk clusters.
- **Fix bugs and add tests.** Run the suite first so you know what green looks like.
- **Docs.** Corrections and clearer explanations are always welcome.

## Setup

```bash
npm install
cp .env.example .env.local   # see README for the minimum variables
npm run dev
```

## Before you open a PR

```bash
npm run typecheck
npm test
```

Both should pass. If you change behavior, add or update a test next to the code (`*.test.ts`).

## Pull requests

- Keep PRs focused: one change per PR.
- Use short, imperative commit messages, for example `fix cluster_key persistence bug`.
- Describe what changed and why. Link the issue if there is one.
- Match the existing style: TypeScript, the current design tokens in `app/globals.css`, and no new fonts or accent colors without discussion.

## Things to discuss first

Open an issue before changing any of these:

- Clustering thresholds in `lib/ingest/clustering.ts` and `lib/ingest/tiered-clustering.ts`. They were tuned deliberately.
- The `idea_drops` table schema or existing migrations. Add a new migration instead of editing an old one.
- Adding a new data source that needs credentials or has restrictive terms of service.

Reddit and Product Hunt were evaluated and ruled out as sources. Please don't open PRs for them.

## Security

Don't file vulnerabilities as public issues. See [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contributions are licensed under AGPL-3.0, the same as the project.
