# Northline Policy Intelligence

Political and policy intelligence for Canadian businesses. Northline watches official
government sources, decides which developments matter to an organization's industry and
interests, and explains why. It also tracks legislation and regulation through their stages
and alerts teams when something changes.

- **Coverage today:** Government of Canada (federal) and Quebec (provincial). Municipal
  coverage is **not** available. See [docs/STATUS.md](docs/STATUS.md) for the exact list of
  operational and planned sources.
- **Industries:**
  - Construction and real estate, with in-depth taxonomy.
  - Automotive/transport, financial services, import/export and energy, at standard depth.
- **Not legal advice.** Verified facts from official sources are kept visibly separate from
  AI analysis and from potential implications.

## Documentation

| Document | Contents |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design: data model, ingestion, relevance, AI engine, alerts, security |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Production setup: Supabase, Vercel, cron, Stripe, Resend, AI provider |
| [docs/STATUS.md](docs/STATUS.md) | What is complete, what is tested, what is incomplete, and known limitations |
| [.env.example](.env.example) | Every environment variable, with defaults |

## Local development

Requirements: Node.js ≥ 20.9 and PostgreSQL 16 (binaries on the machine), or a Supabase
project.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your environment file, then set `LOCAL_AUTH_SECRET` (32+ chars) and `CRON_SECRET`:

   ```bash
   cp .env.example .env.local
   ```

3. Start a local Postgres cluster on port 54322 with `northline` and `northline_test`
   databases. Its data lives in `.local/`, which is git-ignored.

   ```bash
   npm run db:local
   ```

   The databases must be UTF8. Clusters created by older versions of this script were
   SQL_ASCII; the script warns about them. To convert one, dump it with
   `pg_dump --encoding=UTF8 -Fc`, drop and re-run `npm run db:local`, then `pg_restore`.

4. Apply migrations. On plain Postgres a small development-only shim provides the Supabase
   `auth` schema and roles.

   ```bash
   npm run db:migrate
   ```

5. Pull real data from the official sources. This respects rate limits and takes a few
   minutes.

   ```bash
   npm run ingest
   ```

6. Start the app at <http://localhost:3000>:

   ```bash
   npm run dev
   ```

Register an account and complete onboarding. The dashboard then ranks real ingested
developments for your profile.

Optional background jobs, which the cron routes also run in production:

```bash
npm run analyze   # AI analysis queue (needs ANTHROPIC_API_KEY)
```

```bash
npm run notify    # alerts, deadline reminders, saved-search alerts, email delivery
```

Other ingestion options:

```bash
npm run ingest -- ca-legisinfo               # one source
```

```bash
npm run ingest -- ca-gazette-p2 --refresh    # re-fetch detail pages
```

```bash
npm run ingest -- --reclassify               # re-apply taxonomy, relevance scoring and places
```

The map's geodata (`src/lib/geo/data/`) is committed. To regenerate it from Natural Earth,
the Institut de la statistique du Québec and GeoNames (licences in `scripts/build-geo.ts`):

```bash
npx tsx scripts/build-geo.ts
```

## Tests

Unit and integration tests run against the `northline_test` database. The integration
suites refuse to run against a database whose name does not contain `test`.

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run lint
```

End-to-end browser test (Playwright, 18 steps) against a running production build:

```bash
npm run build
```

```bash
PORT=3100 npm start
```

```bash
BASE_URL=http://127.0.0.1:3100 npm run e2e
```

The e2e run creates fresh users and organizations with unique emails on each run. Each run
registers two accounts, and sign-up is rate limited to 10 per hour per IP. To run it more than
five times in an hour locally, clear the counter:

```bash
psql "$DATABASE_URL" -c "delete from public.rate_limits where key like 'signup:%'"
```

The e2e run exercises:
- registration, onboarding, the dashboard and filters
- detail pages, the watchlist, search and saved searches
- settings and invitations
- reports and PDF export
- sign-out and sign-in
- cross-organization isolation, invitation acceptance and organization switching

## Demo data

No demo records exist. The intelligence feed contains only developments ingested from
official sources. The schema has an `is_demo` flag for any future demonstration record.
Flagged records are excluded from the feed, relevance scoring, AI analysis and alerts. Wherever
one is shown, it carries a **DEMO** badge.

## Project layout

```
src/app/                 Next.js routes (landing, auth, onboarding, /app, API, cron)
src/components/          UI components (server components by default)
src/lib/ingestion/       HTTP client, pipeline, change detection, source connectors
src/lib/ai/              Provider-agnostic AI analysis engine, schema, citation verification
src/lib/geo/             Map geodata, place extraction, projection
src/lib/                 Relevance scoring, classification, notifications, billing, reports
supabase/migrations/     Schema, row-level security, reference data
supabase/local/          Development-only shim for plain Postgres
scripts/                 migrate, ingest, analyze, notify, build-geo, e2e
tests/                   Vitest suites and saved official-page fixtures
```
