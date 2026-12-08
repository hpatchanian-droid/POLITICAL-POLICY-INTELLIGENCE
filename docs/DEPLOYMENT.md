# Deployment

The target setup is **Supabase** (Postgres and Auth) plus **Vercel** (Next.js and cron).
Optional integrations are AI analysis, Resend email and Stripe billing. Each one is
switched on by its environment variables. When one is missing, the app says so instead of
failing or faking output.

> Status: the deployment path below was not exercised against live Supabase, Vercel, Stripe
> or Resend accounts from this repository. Everything was verified locally against Postgres
> 16 with the same migrations. See [STATUS.md](STATUS.md). Follow the post-deploy checklist at
> the end on the first real deployment.

## 1. Supabase

1. Create a project in a Canadian region (`ca-central-1`) to keep data in Canada.
2. Apply the migrations. Use a **direct** or **session-pooler** connection string, because
   migrations need DDL inside transactions.

   ```bash
   DATABASE_URL="postgres://postgres:<password>@db.<ref>.supabase.co:5432/postgres" ALLOW_LOCAL_SHIM=false npm run db:migrate
   ```

   `ALLOW_LOCAL_SHIM=false` makes the script stop, rather than install the
   development-only auth shim, if it cannot see Supabase's `auth` schema. Alternatively, use
   `supabase db push` with the Supabase CLI. Both read `supabase/migrations/`.
   The migrations install the `unaccent` extension in the `extensions` schema (available on
   Supabase) for accent-insensitive search.
3. Configure Auth (Authentication → URL Configuration):
   - **Site URL:** your `APP_URL`, for example `https://intel.example.ca`.
   - **Redirect URLs:** add `https://intel.example.ca/auth/callback`.
   - Keep email confirmation on. Sign-up and password-reset links return through
     `/auth/callback`.
   - Configure custom SMTP in Supabase for auth emails in production.
4. Copy the **Project URL** and the **anon public key** into `NEXT_PUBLIC_SUPABASE_URL` and
   `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
   - Do **not** use the service-role key anywhere in this app.
   - Server-side privileged access goes through `DATABASE_URL`.
5. Choose the runtime `DATABASE_URL`. Use the **transaction pooler** (port 6543) for
   serverless. The app detects it and disables prepared statements.
6. Check the database role. The role in `DATABASE_URL` must be able to
   `set role authenticated`, which Supabase's `postgres` role can. This is how every user
   request runs under RLS. Quick check in the SQL editor:

   ```sql
   begin; set local role authenticated; select current_user; rollback;
   ```

## 2. Vercel

1. Import the repository. The build command is `npm run build`; no output setting is needed.
2. Set the environment variables (Production and Preview) from `.env.example`. At minimum:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | Transaction-pooler URL |
   | `APP_URL` | Public URL, no trailing slash |
   | `AUTH_PROVIDER` | `supabase` |
   | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | From step 1.4 |
   | `CRON_SECRET` | 16+ random characters (`openssl rand -hex 32`) |
   | `DEFAULT_PLAN` | Plan for new organizations before billing exists |
   | `INGEST_USER_AGENT` | An honest identifier with a contact URL for your deployment |

   You do **not** need `NODE_USE_ENV_PROXY` or `NODE_EXTRA_CA_CERTS` on Vercel. Those are
   only needed in sandboxed development environments behind an HTTPS proxy.
3. **Cron.** `vercel.json` schedules three jobs:

   | Route | Schedule | Purpose |
   |---|---|---|
   | `/api/cron/ingest` | every 30 min | Runs sources that are due (per `sources.refresh_minutes`), within a 240-second budget |
   | `/api/cron/analyze` | every 10 min | Processes queued AI analysis jobs |
   | `/api/cron/notify` | every 15 min | Alerts, deadline reminders, saved-search alerts, email delivery and digests |

   - Vercel sends `Authorization: Bearer $CRON_SECRET` automatically when `CRON_SECRET` is
     set. The routes reject every other request with 401.
   - The routes declare `maxDuration` values of up to 300 seconds. Your Vercel plan must
     allow that function duration.
   - **Vercel Hobby limits cron jobs to once per day,** so these schedules need a Pro plan.
     On Hobby, either reduce the schedules to daily or call the three routes from any
     external scheduler with the bearer header:

     ```bash
     curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://intel.example.ca/api/cron/ingest
     ```

4. **First data load.** Run the first ingestion from a machine with `DATABASE_URL` set, so
   the first visitors see data:

   ```bash
   npm run ingest
   ```

   The cron job keeps it current after that.

## 3. AI analysis (optional)

- Set `ANTHROPIC_API_KEY`. `AI_MODEL` can override the default model, and
  `AI_MIN_SIGNIFICANCE` sets the threshold for automatic analysis (default 40).
- `AI_PROVIDER=none` disables analysis explicitly.
- Without a key, detail pages show "AI analysis is not configured", and nothing is queued.
- The provider sits behind an interface (`src/lib/ai/provider.ts`). Another vendor can be
  added without touching the engine, the UI or stored analyses.

## 4. Email via Resend (optional)

1. Verify your sending domain in Resend and set `RESEND_API_KEY`.
2. Set `EMAIL_FROM`, for example `Northline <alerts@your-domain.ca>`.

Without Resend, alerts still appear in the app. Email outbox rows are recorded as `skipped`
and are not retried later, so enabling email does not send a backlog. Invitations show a
copyable link instead of sending an email.

## 5. Stripe billing (optional)

1. In Stripe, create one Product and recurring Price per plan (Starter, Professional,
   Enterprise). Prices are set only in Stripe; the code contains none.
2. Set `STRIPE_SECRET_KEY` and the `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_PROFESSIONAL` and
   `STRIPE_PRICE_ENTERPRISE` variables.
3. Add a webhook endpoint at `https://intel.example.ca/api/stripe/webhook`. Subscribe it to
   these events:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`

   Then set `STRIPE_WEBHOOK_SECRET` to the endpoint's signing secret.
4. Enable the Customer Portal in Stripe settings.

Until Stripe is configured, Settings → Plan & billing says billing is not set up, and new
organizations get `DEFAULT_PLAN`.

## 6. Post-deploy checklist

Run these checks on the first real deployment. They cover the paths that could not be tested
from this repository.

- [ ] Sign up with a real email, confirm it, and complete onboarding. This tests the Supabase
      Auth path, including `/auth/callback`.
- [ ] Request a password reset and complete it.
- [ ] Call `/api/cron/ingest` without the header and check it returns 401; call it with the
      header and check it returns 200. Then check Sources shows recent successful runs.
- [ ] Open a development, request AI analysis, and confirm citations show verification
      marks.
- [ ] Track an item, wait for a change or deadline, and confirm the in-app alert and the
      email (with Resend configured).
- [ ] Run a Stripe test-mode checkout, then confirm the plan updates after the webhook and
      the Customer Portal opens.
- [ ] Invite a second user, accept as that user, and confirm they cannot see another
      organization's data.
- [ ] Generate a report and download the PDF.

## Operations

- **Source health:** the Sources page and the dashboard show each source's last run and
  errors. A connector that breaks because a government site changed format records a failed
  run and does not corrupt existing data.
- **Re-processing:**
  - `npm run ingest -- <source> --refresh` re-fetches detail pages.
  - `npm run ingest -- --reclassify` re-applies taxonomy and scoring after a taxonomy change.
- **Backups:** use Supabase's point-in-time recovery or daily backups.
- **Secrets rotation:**
  - Rotating `CRON_SECRET` needs no downtime: update it in Vercel and redeploy.
  - Rotating `LOCAL_AUTH_SECRET` (local auth only) signs everyone out.
