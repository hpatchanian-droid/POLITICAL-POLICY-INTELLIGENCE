# Status — 2026-12-08

This document separates three things:
- what is built **and tested**
- what is built but **could not be tested** in this environment
- what is **not built**

Nothing in this list is claimed as working unless a test or a manual run exercised it.

## Test results (2026-12-08)

| Check | Result |
|---|---|
| `npm run typecheck` (tsc, strict) | Pass, 0 errors |
| `npm run lint` (ESLint, Next config) | Pass, 0 errors, 0 warnings |
| `npm test` (Vitest, against real Postgres 16, UTF8) | **13 files, 145 tests, all passing** |
| `npm run build` (Next.js production build) | Pass |
| `npm run e2e` (Playwright against `next start`) | **22/22 steps passing** |
| Cron routes | 401 without `CRON_SECRET`, 200 with it; a second notify run creates nothing |
| Live ingestion, all 7 operational sources | Success, 0 errors; robots.txt enforced; re-runs report records unchanged |

Test suites:

| Suite | Covers |
|---|---|
| `status` | Federal and Quebec bill-status normalization (royal assent ≠ in force, died on the Order Paper, outside order of precedence) |
| `classify` | Topic and industry classification, primary vs secondary topics, French terms, French ministerial portfolio titles not counted as subject evidence |
| `scoring` | Relevance reasons, caps, the critical gate, the high gate for administrative instruments, jurisdiction and keyword weighting |
| `decode` | Charset decoding (stray invalid byte, legacy encodings, BOM) |
| `robots` | robots.txt parsing against the real Assemblée nationale file; wildcards; 4xx/5xx handling; caching; `Retry-After` |
| `parsers` | Each connector's parser against **real official pages saved on 2026-12-08** (LEGISinfo JSON, Gazette Parts I and II, Assemblée nationale, Québec press-release RSS, Gazette officielle du Québec issue list and issue index, Canada.ca news API feed and a news release). The Canada.ca pages were saved with the connector's own HTTP client after canada.ca refused a generic page-saving tool |
| `qc-gazette-text` | Text extraction from **real Gazette officielle du Québec PDFs** (a draft regulation, a regulation and a ministerial order): header removal, hyphenation, comment period, coming into force, enabling act, notice purpose, the earlier draft a regulation cites (page or issue only, across line breaks); a PDF that forbids copying yields no text |
| `pipeline` | Insert, version and typed change detection; places named in the text stored and replaced when the text changes; Québec draft ↔ final links in either arrival order, without guessing; derived fields outside the content hash; calendar dates; first-time text retrieval recorded as 'retrieval', not as a change at the source; alert generation; dedupe across runs; email outbox; changes before an organization existed are ignored |
| `geo-places` | Place extraction: federal and Québec datelines, seat-of-government datelines skipped, municipal designations (English and French), "Place, Province" pairs; no false matches on province lists, mailing addresses, signing lines, institutions, ridings, portfolios or agreements; linear time on long capitalized text; gazetteer and map-data integrity (13 provinces and territories, >1,000 Québec municipalities, 17 regions, coordinates inside Canada); projection and zoomed views |
| `ai` | Citation verification, injection detection and wrapping, the engine with a mock provider, re-queue on source change, no analysis for records without source text |
| `search` | Accent-insensitive search ("quebec" and "québec" return the same results) |
| `rls` | Cross-organization isolation for reads and writes, role restrictions, places read-only for users, profile column restrictions, invitations bound to the invitee's email |
| `auth` | Local sign-up and sign-in, session verification and tampering, reset tokens, rate limiting |

The e2e steps cover:
- the landing page
- auth redirect, registration and onboarding
- dashboard and feed filters
- detail-page panel separation
- save, track and keyword watchlist
- French search and saved search
- a Gazette officielle du Québec draft regulation: purpose and impact from the notice, comment period with the notice's wording, enabling act, stored text, link to the official PDF
- a Québec final regulation linked to the draft it cites (issue date and page shown), and the draft linking back
- accent-insensitive search for a Québec government release
- the map: pins drawn, a place selected from the table with the passage that names it, through to the development and back, and the Quebec and southern Quebec views
- regulatory page
- profile save, which recomputes relevance
- notification preferences
- member invitation
- report and PDF download
- sources and alerts pages
- sign out and sign in
- another organization getting a 404 on a report and its PDF
- that user then accepting an invitation and switching between both organizations

## Complete and tested

- **Official-source ingestion with real data.** The local database holds 874 developments:
  606 federal and 268 Quebec.

  | Source | Records |
  |---|---|
  | LEGISinfo bills (federal) | 208 |
  | Canada Gazette Part I | 120 |
  | Canada Gazette Part II | 96 |
  | Government of Canada news | 182 |
  | Assemblée nationale du Québec bills (current and previous session) | 95 |
  | Gazette officielle du Québec, Partie 2 (last 6 issues in full, and draft regulations from the 20 issues before them; with text) | 165 |
  | Gouvernement du Québec press releases (feed's current window) | 8 |

  The client sends an honest User-Agent and throttles requests per host. It honours
  robots.txt and `Retry-After`, and decodes charsets correctly.
- **Map (`/app/map`).** Places named in the official text of each development, drawn as
  pins on a map of Canada, with Quebec and southern Quebec views.
  - Places come only from unambiguous signals in the text: datelines, municipal
    designations ("Ville de Laval", "MRC du Domaine-du-Roy", "Township of Nipigon"),
    "Place, Province" pairs and a short list of large cities. A name shared by several
    places is skipped rather than guessed. Each place keeps the passage it came from, shown
    on the map and on the development's page.
  - Datelines from Ottawa, Gatineau and Québec City are not used: they say where a
    department issued a release, not where the measure applies.
  - Pins are sized by the number of developments and coloured by the highest priority for
    the organization's profile. Filters match the feed's; the default period is 90 days.
  - Quebec is shaded as provincially monitored; other provinces are hatched and labelled as
    federal-only. Federal developments that name no place are counted beside the map
    ("apply across Canada"), not pinned.
  - In the 874 records, 130 name at least one place (234 place mentions, 29 of them datelines). Every
    match was reviewed by hand while building the rules; the false matches found were fixed
    and are covered by tests. The rest are genuine mentions, though some are incidental (a
    conference venue, a company's head office).
  - Server-rendered SVG: no tile server, no third-party map service, no client-side map code.
    Every pin is a link, and the same data is in a table below the map.
- **Change detection.** Each change creates a version snapshot and typed change records
  (status, stage, deadline, effective date, title, content).
- **Legislation tracker.** Status is normalized while the source's own wording is kept and
  shown. Royal assent, coming-into-force and dead-bill handling are conservative.
- **Regulatory monitoring.** Proposed regulations with comment deadlines (Part I), final
  regulations (Part II), and a reminder on the regulatory page that a registered regulation
  is not necessarily in force.
  - **Quebec:** draft regulations, regulations, orders in council and notices from the
    *Gazette officielle du Québec*, Partie 2. Each instrument's text is extracted from its
    official PDF: all 165 records, 0 errors, also verified through the cron route inside the
    production server. The last 6 issues are read in full; the 20 before them (back to the
    end of June) are read for draft regulations only, so that final regulations can be
    linked to their drafts.
    - **Draft → final links.** A final regulation's notice states where its draft appeared
      ("le projet de règlement a été publié à la page 3812 de la Gazette officielle du
      Québec du 30 juin 2026"). The draft is found by that issue and page, or, when only
      the issue is cited, by an identical title in it; anything other than exactly one
      candidate is not linked. Both detail pages link to each other. Of the 9 final
      regulations, 2 cite a draft in their text and both are linked; the other 7 cite
      none. One draft re-published for government approval
      cites an earlier draft by issue only; no title matches, so it is shown as a citation,
      not linked.
    - The PDFs are encrypted against modification only. Their permission flags allow
      copying and text extraction, and the connector checks that flag on every file; a PDF
      that forbids it is kept as an index-only record and the detail page says so.
    - From the notice's own wording: comment periods of draft regulations (4 of 5 drafts;
      the fifth is a regulation filed under the wrong heading, per the issue's erratum),
      coming-into-force dates of regulations and orders (9 of 9 regulations, 6 orders) and
      enabling acts. Computed dates are shown with the wording they came from; dates the
      text gives directly are marked as stated. Clauses with exceptions are left unset.
    - The notice's purpose and impact sentences are shown verbatim, labeled "as stated in
      the notice".
    - Storing text that was always published is recorded as a "retrieval", not as a change
      at the source, and is never alerted on.
- **Quebec government news.** Communiqués from the Gouvernement du Québec RSS feed
  (`quebec.ca/fil-de-presse.rss`). Statements from parliamentary party wings and parties
  published on the same feed are excluded: they are not government announcements. Media
  advisories are labeled as such.
- **Explainable relevance ranking.** Each organization's score comes with point-by-point
  reasons. For a construction profile: 8 critical, 48 high, 114 medium and 663 low out of
  833 (measured before the draft back-read added 41 older drafts). Administrative instruments (appointments, delegations, designations) are capped at
  Medium, and stay Low when they mention your subjects only in their full text.
- **Detail pages.** The three panels are visibly separate:
  - **VERIFIED FACTS**
  - **AI ANALYSIS**: shows its honest state when not configured, not in plan, failed or stale
  - **POTENTIAL IMPLICATIONS**

  Detail pages also show the timeline, votes, related items, classification evidence and
  change history.
- **Search and saved searches.** Full-text search in English and French, plus filters.
  Search ignores accents (Postgres `unaccent`).
- **Auth and tenancy.**
  - Local auth provider.
  - Organizations with owner, admin, analyst and viewer roles.
  - Invitations (copy-link when email is off) and an organization switcher.
  - Onboarding with industries, topics, keywords and jurisdictions.
- **Security.** RLS isolation, rate limiting, audit log, `CRON_SECRET`-protected jobs and
  safe redirect handling.
- **In-app alerts.**
  - New items and changes, deadline reminders and saved-search matches.
  - No duplicates: dedupe keys protected by a unique index, verified across repeated runs.
- **Email pipeline up to the provider.** Messages go through the outbox; realtime emails and
  daily/weekly digests follow each user's preferences, and `emailed_at` prevents re-sends.
- **Reports.** Immutable snapshots with an HTML view and PDF export.
- **Plan entitlements.** Enforced in server actions: tracked items, saved searches, members,
  AI, reports, realtime alerts and industries. The code contains no prices.
- **Landing page.**
  - Counts come live from the database. Coverage is listed honestly, with planned sources
    marked "planned".
  - Plans are shown without prices.
  - No testimonials, partners or performance statistics.
  - A not-legal-advice disclaimer.

## Built but not verified against the live third-party service

Each of these is implemented and type-checked, and its local logic is tested. None has run
against a real account. Use the checklist in [DEPLOYMENT.md](DEPLOYMENT.md#6-post-deploy-checklist).

| Area | What was tested | What was not |
|---|---|---|
| AI analysis (Anthropic) | Prompt building, injection safeguards, schema validation, citation verification, storage and versioning, re-queue on change, using a mock provider | No live API call was made: no key was available. The structured-output request shape has not been exercised against the API. |
| Supabase Auth | The local provider, the shared `auth.users` model, RLS through `withUser` (the same claims mechanism Supabase uses) | Sign-up, confirmation, `/auth/callback` and password reset against a real Supabase project |
| Email (Resend) | The outbox, dedupe and digest scheduling; sends recorded as `skipped` without a key | Actual delivery and rendering in mail clients |
| Stripe | Plan and price mapping logic, entitlement enforcement, the UI's "not configured" state | Checkout, Customer Portal and webhook signature verification with a real account |
| Vercel Cron | The routes, called directly with and without the secret | Scheduled invocation on Vercel. Hobby-plan schedule limits apply; see DEPLOYMENT.md. |

## Not built (incomplete)

- **Gazette officielle du Québec, Partie 1.** Not ingested: the site's robots.txt
  disallows it.
- **Long Quebec instruments.** Stored text stops at 40,000 characters, as for the Canada
  Gazette (2 of 124 instruments, both large tables). Dates are derived from the full text
  before it is cut, and the detail page says when text was cut.
- **Draft → final linking for the Canada Gazette.** Only Quebec instruments are linked.
  Canada Gazette Part II regulations are not yet linked to their Part I drafts.
- **Quebec drafts older than about six months.** Not read, so a final regulation citing an
  older draft shows the citation without a link.
- **AI analysis of Quebec Gazette text.** The records now qualify for analysis, but, like
  all AI analysis, it has not been run against the live API.
- **Quebec news history.** The RSS feed only carries the most recent releases; older
  releases are not back-filled.
- **Map limitations.**
  - Places are points (centres), not boundaries; there are no municipal or MRC outlines.
  - At the national scale, nearby pins overlap (for example around Toronto and Montréal).
    The zoomed views, the side list and the table reach every place; there is no clustering.
  - Places outside Quebec come from GeoNames' list of populated places; a small place
    missing from it is not found.
  - Matching is automatic. Some matches are incidental rather than the measure's subject
    (a conference held in Ottawa, a company headquartered in Montréal); the passage is shown
    so a reader can tell.
- **Municipal coverage.** None. Montréal is listed only as a planned source, and the product
  does not claim municipal coverage anywhere.
- **Provinces other than Quebec.** None.
- **No demo dataset.** The `is_demo` flag and the DEMO labeling exist, but no demo records
  were created. The feed contains only real ingested records.
- **No legal pages.** Terms of service, privacy policy and a data-processing agreement
  are still to be written, with counsel, before commercial launch. The plans section on the
  landing page has no prices by design; pricing is a business decision.
- **No bill-text diffing.** Changes are detected at the record level: status, stage, dates
  and summary text. There is no clause-by-clause comparison between bill versions.
- **No automatic retry for failed emails beyond the next cycle.** A failed realtime alert
  email is retried on the next notify run. A failed digest waits for the next digest period.
- **No observability stack.** Errors appear in ingestion runs, the Sources page and the
  server logs. No external error tracking or metrics are integrated.
- **Accessibility and mobile.** The app uses semantic HTML. On a phone-sized screen the
  dashboard fits without horizontal scrolling and has its own navigation strip (checked on
  an iPhone 13 viewport). No formal accessibility audit has been done.

## Data-quality issues found and fixed during QA

- **Calendar dates shown a day early.** `date` columns (a Gazette issue date, a comment
  deadline) were read as UTC-midnight instants and shown in Eastern time, so "closes
  December 21" appeared as December 20. They are now read as calendar days and shown as
  such; a test covers it. Deadline chips, which use timestamps, were not affected.

- **Place extraction was slow on one record.** A pattern with nested repetition took 58
  seconds on a long list of capitalized titles (catastrophic backtracking); all 833 records
  took 90 seconds. Extraction now finds the anchor (a province name or a designation) with a
  simple pattern and reads the neighbouring words with a linear scan: 0.2 seconds for all
  records. A test guards against regressions.
- **Seats of government on the map.** Ottawa datelines would have put dozens of unrelated
  federal releases on Ottawa. Datelines from Ottawa, Gatineau and Québec City, including
  header variants such as "October 28, 2026 | Ottawa, ON | Health Canada", are skipped.

- **Mojibake.** 159 Gazette records were corrupted because one invalid byte triggered a
  whole-document fallback to windows-1252. Fixed in `decodeBody`, then re-ingested; 0
  corrupted records remain.
- **Junk records.** 18 Gazette section headings had been parsed as records. The parser was
  fixed and the records removed.
- **Bad Quebec author names.** Five Quebec bills showed "Nouvel auteur" as the author. The
  parser was fixed.
- **Database encoding.** The local cluster had been created as SQL_ASCII, which stores
  bytes without validating them. It was dumped, recreated as UTF8 (`C.UTF-8`) and restored;
  `scripts/local-db.sh` now creates UTF8 databases and warns about old ones, and the test
  suite refuses a non-UTF8 database.
- **Ministerial titles as evidence.** Quebec releases signed by, for example, "la ministre
  responsable de l'Habitation" were classified as housing news. French portfolio titles,
  ministry names ("ministère du Développement économique, de l'Innovation et de
  l'Énergie", followed through all their parts) and ministerial-office publishers
  ("Cabinet du ministre …") are no longer used as evidence.
- **Appointment decrees ranked Medium.** Once Gazette text was stored, deputy-minister
  appointments matched sector terms in their body. They now stay Low unless the title or
  summary names the subject. A dangerous-goods trucking order kept its transport topic
  through new French and English terms (camions, matières dangereuses, trucks, dangerous
  goods).
- **Over-ranking.** 80+ items ranked "critical" for one profile. Fixed by recalibrating the
  scoring (primary vs secondary topics, an overlap cap and a significance gate for
  critical).
