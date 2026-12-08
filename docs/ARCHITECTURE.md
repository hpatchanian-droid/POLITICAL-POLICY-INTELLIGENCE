# Architecture

Northline is a single Next.js 16 application backed by Postgres. The schema is
Supabase-compatible. Background work runs as authenticated cron routes, which can also run as
CLI scripts. There is no separate worker service.

```
 Official sources ──► Connectors ──► Ingestion pipeline ──► developments (+versions, changes, events)
 (LEGISinfo, Gazette,  (per source)   hashing, change         │
  Canada.ca, AssNat)                  detection, classify     ├──► Relevance engine ──► relevance_scores (per org)
                                                              ├──► AI queue ──► AI engine ──► ai_analyses (versioned)
                                                              └──► Notification cycle ──► notifications, email_outbox
 Users ──► Next.js (server components + server actions) ──► withUser() under RLS ──► Postgres
```

## Stack

| Concern | Choice |
|---|---|
| Web app | Next.js 16 (App Router, server components, server actions, `proxy.ts`), React 19, Tailwind v4 |
| Database | Postgres 16 / Supabase via `postgres.js` |
| Auth | Supabase Auth (`@supabase/ssr`) in production; a local provider (bcrypt + HS256 JWT cookie) for development, CI and self-hosting |
| Validation | zod 4 for every form, server action, AI output and source payload |
| Parsing | cheerio (HTML), fast-xml-parser (RSS), JSON APIs |
| AI | Provider interface; Anthropic implementation using structured outputs |
| Email | Resend over HTTPS (optional) |
| Billing | Stripe Checkout, Customer Portal and webhooks (optional) |
| PDF | `@react-pdf/renderer`, server-side |
| Tests | Vitest (unit and integration against a real Postgres), Playwright e2e script |

## Data model (`supabase/migrations`)

- **Reference:** `jurisdictions`, `institutions`, `sources`.
  - A source has a `connection_status` of `operational`, `planned` or `degraded`.
  - Planned sources are listed honestly and are never ingested.
- **Intelligence:**
  - `developments` is the canonical record. It holds `type`, title in English and French,
    official summary, `body_text`, `source_url`, `content_hash`, `version`, dates
    (published, deadline, effective), `classification` (JSON with matched terms) and
    `significance`.
  - `development_versions` stores a full snapshot for each content change.
  - `development_changes` holds typed diffs (status change, deadline set, text change and so
    on). Alerts are generated from it.
  - `development_events`: legislative stages and votes with dates.
  - `development_references`, `development_relations`: linked records.
  - `legislation`: bill number, chamber, normalized status plus the source's own stage
    wording, and royal assent and coming-into-force facts.
  - `regulatory_items`: Gazette part, regulation number (SOR/SI), enabling act and
    consultation deadline.
  - `ai_analyses`: versioned AI output. Each row is tied to the exact `source_version` and
    `source_content_hash` it was generated from.
- **Tenancy:** `profiles`, `organizations`, `organization_members` (roles: owner, admin,
  analyst, viewer), `organization_invitations` (stores only a SHA-256 token hash) and
  `intelligence_profiles`.
- **Per-organization state:** `relevance_scores`, `saved_developments`, `tracked_items`
  (developments, topics or keywords), `saved_searches`, `notifications` (unique
  `dedupe_key`), `notification_preferences`, `reports` (immutable snapshots) and
  `audit_logs`.
- **Operational:** `ingestion_runs`, `email_outbox`, `rate_limits`, `jobs`.

### Row-level security

Every tenant table has RLS policies keyed on `is_org_member(org_id)` or
`has_org_role(org_id, min_role)`. Public intelligence tables are readable by authenticated
users and writable only by the service role.

User-facing code never queries with elevated rights. `withUser(userId, fn)` opens a
transaction that runs `set local role authenticated` and sets `request.jwt.claims`, which is
exactly what Supabase PostgREST does. Every query in that transaction is therefore filtered
by the same policies.

`adminDb()`, which bypasses RLS, is limited to ingestion, background jobs, webhooks and a
few audited server paths. One example is applying `DEFAULT_PLAN` at onboarding.

Hardening in migration 4:
- Users can update only `full_name` and `active_organization_id` on their profile.
- Accepting an invitation matches the invitee by the email in `auth.users`, never by a
  user-editable field.

`tests/rls.test.ts` checks cross-organization isolation for reads and writes.

## Ingestion (`src/lib/ingestion`)

- **HTTP client (`http.ts`):**
  - Sends an honest User-Agent and applies a per-host minimum interval between requests.
  - Retries 429 and 5xx responses with backoff, honouring `Retry-After` (capped at 2
    minutes).
  - Checks every URL against the host's `robots.txt` (RFC 9309, `robots.ts`) and caches the
    rules per host for 24 hours.
    - A missing `robots.txt` (4xx) means no restrictions.
    - A failing one (5xx or unreachable) blocks the host for 10 minutes.
  - Decodes bodies by declared charset. Non-fatal UTF-8 decoding prevents a single invalid
    byte from garbling a whole page.
- **Connectors (`connectors/`):** each one is an async generator that yields normalized
  records.

  | Source id | Source | Notes |
  |---|---|---|
  | `ca-legisinfo` | LEGISinfo JSON (Parliament of Canada) | Bills, stages, royal assent |
  | `ca-gazette-p1` | Canada Gazette Part I | Proposed regulations and notices, with comment deadlines |
  | `ca-gazette-p2` | Canada Gazette Part II | Registered regulations (SOR/SI) |
  | `ca-news` | Government of Canada news API | |
  | `qc-assnat-bills` | Assemblée nationale du Québec bills | Stages, authors, current and previous sessions |
  | `qc-news` | Gouvernement du Québec press-release RSS | Excludes party statements; media advisories labeled |
  | `qc-gazette-officielle` | Gazette officielle du Québec, Partie 2 | Last `QC_GAZETTE_ISSUES` issues (default 6) from the HTML index; each instrument's text extracted from its official PDF (`pdf.ts`), with comment period, coming into force, enabling act and notice purpose read from the text |

- **PDF text (`pdf.ts`):** text is extracted with pdf.js (`unpdf`) only when the PDF's
  permission flags allow copying (ISO 32000-1, bit 5). Otherwise the connector gets
  `copy_not_permitted` and keeps the record index-only. Downloads go through the same
  robots.txt check and throttle (`fetchBytes`), capped at 25 MB.
- **Pipeline (`pipeline.ts`):**
  1. Normalizes each record and computes a content hash.
  2. Inserts it, or for a changed hash bumps the version, writes a version snapshot and
     records typed changes.
  3. Re-uses stored detail pages when the listing has not changed. `--refresh` forces a
     re-fetch.
  4. A connector that re-reads immutable published text sets `backfill`: differences in
     stored text, and in deadlines or effective dates derived from it, are recorded as
     `retrieval` changes (never alerted on, `last_changed_at` untouched). Title and status
     changes are still recorded as real changes.
  5. Every run is logged in `ingestion_runs` and updates the source's health, which is shown
     on the Sources page and the dashboard.
- **Legislative status (`src/lib/legislation/status.ts`):** maps the source's wording to
  normalized statuses. The rules are deliberately conservative:
  - Royal assent is not the same as in force.
  - Passing one chamber is not the same as enacted.
  - A bill from an ended session is "died on the Order Paper".
  - Private members' bills outside the order of precedence are labeled as such.

## Classification and relevance

- **`classify.ts`** applies the taxonomy in `taxonomy.ts` (industries, topics, and English
  and French terms) to the title, summary and body. It records which terms matched and
  where.
  - A **primary** topic needs a hit in the title, or a strong hit in the summary.
  - Body-only matches are **secondary**. They are kept only when no primary topic exists,
    and then only the top two.
  - This avoids ranking long omnibus documents as relevant to everything.
- **`scoring.ts`** computes a 0–100 score per organization. Every point comes with a
  human-readable reason, which the detail page shows under "Why this is relevant".
  - **Industry match:** strong when it comes from subject terms; weak when it comes only from
    full text or the issuing institution.
    French ministerial portfolio titles ("ministre responsable de l'Habitation"), ministry
    names ("ministère … de l'Énergie") and ministerial offices as publishers are stripped
    before matching, so a signature or an institution's name is not evidence of a subject.
  - **Topic and keyword matches:** title and summary hits outweigh body hits. Overlapping
    subject signals are capped at 50, with an explicit "overlap" reason.
  - **Jurisdiction:** matched against the profile.
  - **Significance and urgency:** a comment deadline within 7 days scores highest and one
    within 30 days scores less. An open deadline further out adds a little. A change in the
    last 7 days adds a little more.
  - **Penalties:** dead bills are penalized.
  - **Caps:** without a subject match, the score is capped at 25. "Critical" (75 or more)
    additionally requires significance of at least 45.
    "High" (55 or more) requires significance of at least 20, so administrative instruments
    (appointments, delegations, designations, administrative decrees) are capped at 44,
    and at 34 (Low) when your subjects appear only in their full text.
  - **Priority bands:** critical 75+, high 55+, medium 35+, otherwise low.
- **`relevance.ts`** recomputes scores for changed developments, and for every development
  when an organization's profile changes.

## AI analysis engine (`src/lib/ai`)

- **Provider interface (`provider.ts`):** `AnalysisProvider` with `analyze(prompt)`.
  - The Anthropic implementation uses structured outputs validated against a zod schema
    (`schema.ts`).
  - The model is configurable (`AI_MODEL`). Another vendor can be added by implementing the
    interface.
  - With no key, the product says analysis is not configured; it does not fake output.
- **Grounding (`engine.ts`):**
  - The prompt contains only the development's own official text and structured metadata.
  - Records without stored source text (e.g. a Gazette officielle du Québec PDF that does
    not permit text extraction) are not analyzed: `hasSourceText` returns false and no job
    is queued.
  - Each source has an ID (S1, S2…).
  - The output must cite a source ID plus a verbatim quote for each claim.
- **Prompt-injection safeguards (`prompt.ts`):**
  - Source text is wrapped in `<source_document>` tags, sanitized against tag spoofing, and
    declared untrusted data.
  - Instruction-like content is detected heuristically, recorded and shown. The model is
    told to report such content as a source anomaly rather than follow it.
- **Citation verification (`verify.ts`):** each citation counts as verified only if its
  quote appears in the cited source after normalization. Unverified citations are flagged in
  the UI, and counts are stored.
- **Versioning (`queue.ts`):**
  - Every analysis stores the provider, model, `PROMPT_VERSION`, source version and source
    content hash.
  - When a development's content hash changes, a new analysis job is queued. The
    development must meet `AI_MIN_SIGNIFICANCE` or rank high or critical for at least one
    organization. Jobs are deduplicated per content hash.
  - Users on plans with AI analysis can also request an analysis, or a re-analysis of a
    stale one. These requests are rate limited.
  - The UI marks the old analysis as stale until the new one completes.
- **Display:** the detail page keeps three panels visibly separate.
  - **Verified facts:** straight from the source.
  - **AI analysis:** with citations and verification marks.
  - **Potential implications:** explicitly framed as possibilities, not legal advice.

## Alerts and digests (`src/lib/notify.ts`)

`runNotificationCycle()` runs from `/api/cron/notify` or `npm run notify`. It does four
things:

1. **Change alerts:**
   - Generated from un-notified `development_changes` for each organization whose relevance
     or watchlist matches.
   - Changes detected before the organization existed are ignored.
   - New items older than 14 days are not announced.
   - Items on the organization's watchlist are raised to at least high priority.
2. **Deadline reminders:** for comment periods closing within 7 days.
3. **Saved-search alerts:** new matches since each search was last checked.
4. **Email delivery:**
   - Realtime emails go out for organizations entitled to them. Daily and weekly digests are
     sent according to each member's preferences.
   - `emailed_at` and the outbox prevent re-sending.
   - Without Resend, outbox rows are marked `skipped` rather than pretending to send.

Every notification has a deterministic `dedupe_key` protected by a unique index:
- `new:{dev}`
- `chg:{change}`
- `deadline:{dev}:{date}`
- `ss:{search}:{dev}`

Re-running the cycle never duplicates a notification.

## Reports

`buildReport()` snapshots the filtered, ranked items (up to 150) together with their verified
facts and analysis summaries into `reports.content` as JSON. The snapshot is immutable, so
later source changes do not rewrite past reports.

The HTML view and the PDF route (`/app/reports/[id]/pdf`) render that snapshot. Both are
org-scoped through RLS, and other organizations get a 404.

## Billing and entitlements

- `src/lib/plans.ts` defines entitlements per plan:
  - tracked items, saved searches and members
  - AI analysis, reports, email and realtime alerts
  - number of industries
- No prices exist in code.
- Server actions enforce entitlements. Checkout and Customer Portal sessions are created
  server-side.
- `/api/stripe/webhook` verifies signatures and maps price IDs (`STRIPE_PRICE_*`) to plans.
  It updates the plan and subscription status of the organization.

## Security summary

- **Secrets:**
  - Secrets are server-only. Only `NEXT_PUBLIC_SUPABASE_URL` and
    `NEXT_PUBLIC_SUPABASE_ANON_KEY` reach the browser.
  - `src/lib/env.ts` validates configuration and is never imported by client components.
- **Isolation:** tenants are isolated by RLS, which tests cover.
- **Authorization:** role checks (`hasRole`) run on every privileged server action.
- **Rate limiting:** Postgres-backed fixed windows, which work across serverless instances,
  cover:
  - sign-in, per IP and per email
  - sign-up and password reset
  - organization creation and invitations
  - AI analysis requests and report generation
- **Audit log:** records invitations, role changes, member removal, profile updates, report
  creation and deletion, AI analysis requests and checkout starts. Admins can see it in
  Settings.
- **Cron routes:** they require `Authorization: Bearer $CRON_SECRET`, compared in constant
  time.
- **Redirects:** only same-site paths are accepted as `next` targets; backslashes and overlong
  values are rejected.
- **Data from sources:**
  - Ingested text is treated as untrusted. It is rendered as text, never as HTML.
  - It is also treated as untrusted in AI prompts.

## Search

`developments.search` is a generated `tsvector` (simple configuration) over title,
summary, body and identifiers, wrapped in `public.immutable_unaccent`, which calls the
`unaccent` extension installed in the `extensions` schema. Queries go through the same
function, so accents are ignored on both sides. A title `ilike` fallback catches partial
words.
