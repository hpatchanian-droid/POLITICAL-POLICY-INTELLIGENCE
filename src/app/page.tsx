import { ArrowRight, CheckCircle2, Landmark, Radar, Scale, ShieldCheck, Sparkles, Target } from "lucide-react";
import { brand } from "@/config/brand";
import { adminDb } from "@/lib/db";
import { ButtonLink, Logo } from "@/components/ui/primitives";
import { PLANS, type PlanId } from "@/lib/plans";
import { INDUSTRIES } from "@/lib/taxonomy";
import { getSession } from "@/lib/auth/session";

export const revalidate = 600;

async function coverageStats() {
  try {
    const sql = adminDb();
    const [r] = await sql`
      select count(*) filter (where type = 'bill')::int as bills,
             count(*) filter (where type in ('regulation_proposed','regulation_final','consultation','order','notice'))::int as regulatory,
             count(*) filter (where type = 'announcement')::int as announcements,
             (select count(*)::int from public.sources where connection_status = 'operational') as live_sources
      from public.developments where not is_demo`;
    return r as { bills: number; regulatory: number; announcements: number; live_sources: number };
  } catch {
    return null;
  }
}

/** Short public descriptions; coverage status itself always comes from the sources table. */
const SOURCE_DETAIL: Record<string, string> = {
  "ca-legisinfo": "Every federal bill, its stage, votes and Royal Assent",
  "ca-gazette-p1": "Proposed regulations, consultations and comment deadlines",
  "ca-gazette-p2": "Registered regulations and orders, with coming-into-force dates",
  "ca-news": "Departmental news releases, backgrounders and statements",
  "qc-assnat-bills": "Quebec bills, stages and assent, current and previous sessions",
  "qc-gazette-officielle": "Draft regulations, regulations and orders (official index, linked to each PDF)",
  "qc-news": "Press releases from Quebec ministries and public bodies",
  "qc-municipal-mtl": "By-laws, zoning and council decisions",
};

type SourceRow = { id: string; name: string; publisher: string; connection_status: string; enabled: boolean };

async function coverageSources(): Promise<SourceRow[] | null> {
  try {
    return (await adminDb()`
      select s.id, s.name, s.publisher, s.connection_status, s.enabled from public.sources s
      join public.jurisdictions j on j.code = s.jurisdiction_code
      order by case j.level when 'federal' then 0 when 'provincial' then 1 else 2 end, s.id`) as unknown as SourceRow[];
  } catch {
    return null;
  }
}

function sourceState(s: SourceRow): { live: boolean; note: string | null } {
  if (s.connection_status === "planned" || !s.enabled) return { live: false, note: "planned" };
  if (s.connection_status === "operational") return { live: true, note: null };
  if (s.connection_status === "not_connected") return { live: false, note: "connected — first sync pending" };
  return { live: false, note: "temporarily unavailable" };
}

export default async function Landing() {
  const [stats, session, sources] = await Promise.all([coverageStats(), getSession(), coverageSources()]);
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-ink-950/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-6">
          <Logo /><span className="text-sm font-semibold">{brand.name}</span>
          <nav className="ml-8 hidden gap-6 text-sm text-fg-2 md:flex">
            <a href="#coverage" className="hover:text-fg">Coverage</a>
            <a href="#how" className="hover:text-fg">How it works</a>
            <a href="#industries" className="hover:text-fg">Industries</a>
            <a href="#plans" className="hover:text-fg">Plans</a>
          </nav>
          <div className="ml-auto flex gap-2">
            {session ? <ButtonLink href="/app" variant="primary" size="sm">Open workspace</ButtonLink> : (
              <><ButtonLink href="/login" variant="ghost" size="sm">Sign in</ButtonLink><ButtonLink href="/register" variant="primary" size="sm">Create account</ButtonLink></>
            )}
          </div>
        </div>
      </header>

      <section className="border-b border-line">
        <div className="mx-auto grid max-w-6xl gap-12 px-6 py-20 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-xs text-fg-2">
              <span className="h-1.5 w-1.5 rounded-full bg-signal-green" /> Monitoring federal and Quebec sources
            </div>
            <h1 className="text-4xl font-semibold leading-[1.1] tracking-tight md:text-5xl">
              Government decisions,<br />translated into business impact.
            </h1>
            <p className="mt-5 max-w-xl text-lg text-fg-2">{brand.tagline}</p>
            <p className="mt-3 max-w-xl text-sm text-muted">
              {brand.name} monitors bills, regulations and government announcements at the official source, ranks every development for your company,
              and explains why it matters — keeping verified facts, AI analysis and potential implications clearly apart.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/register" variant="primary" size="lg">Set up your intelligence profile <ArrowRight className="h-4 w-4" /></ButtonLink>
              <ButtonLink href="#how" size="lg">See how it works</ButtonLink>
            </div>
          </div>
          <div className="rounded-xl border border-line bg-ink-850 p-5">
            <div className="mb-3 text-xs font-medium uppercase tracking-[0.08em] text-muted">Every item, three clearly separated layers</div>
            <div className="space-y-3">
              <Layer icon={ShieldCheck} tone="text-signal-green" title="Verified facts" text="Status, dates, sponsor, votes, comment deadlines and official summaries — taken from the source record, with a link to it." />
              <Layer icon={Sparkles} tone="text-signal-violet" title="AI analysis" text="What changed and why it matters, with every claim tied to a quote from the source. Quotes are checked automatically." />
              <Layer icon={Target} tone="text-signal-amber" title="Potential implications" text="Possible effects on costs, compliance, contracts and investment — labelled as possibilities, with a confidence level." />
            </div>
          </div>
        </div>
      </section>

      {stats && stats.bills + stats.regulatory + stats.announcements > 0 ? (
        <section className="border-b border-line bg-ink-950">
          <div className="mx-auto grid max-w-6xl grid-cols-2 divide-x divide-line px-6 md:grid-cols-4">
            <Num n={stats.bills} l="Bills monitored" /><Num n={stats.regulatory} l="Regulatory publications" />
            <Num n={stats.announcements} l="Government announcements" /><Num n={stats.live_sources} l="Official sources live" />
          </div>
          <p className="pb-4 text-center text-[11px] text-faint">Live counts from this deployment&apos;s database.</p>
        </section>
      ) : null}

      <section id="how" className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-2xl font-semibold tracking-tight">How it works</h2>
        <div className="mt-8 grid gap-6 md:grid-cols-4">
          <Step icon={Radar} n="1" title="Monitor" text="Connectors poll official sources on a schedule, respecting rate limits. Every change in status, deadline or text is recorded with a timestamp." />
          <Step icon={Landmark} n="2" title="Normalize" text="Records become one consistent model. Bill stages map to accurate statuses — nothing is shown as in force unless the source says so." />
          <Step icon={Scale} n="3" title="Rank for you" text="Each development is scored against your industries, topics, keywords and jurisdictions — with the reasons shown, point by point." />
          <Step icon={Sparkles} n="4" title="Explain & alert" text="Significant items get cited AI analysis. You get in-app alerts and daily or weekly email digests, without duplicates." />
        </div>
      </section>

      <section id="coverage" className="border-y border-line bg-ink-950">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <h2 className="text-2xl font-semibold tracking-tight">Coverage — stated plainly</h2>
          <p className="mt-2 max-w-2xl text-sm text-muted">We only claim coverage for sources that are actually connected. Planned sources are listed as planned.</p>
          {sources ? (
            <ul className="mt-8 grid gap-3 md:grid-cols-2">
              {sources.map((s) => {
                const st = sourceState(s);
                return (
                  <li key={s.id} className="flex items-start gap-3 rounded-lg border border-line bg-ink-900 px-4 py-3">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${st.live ? "bg-signal-green" : "bg-line-strong"}`} />
                    <div>
                      <div className="text-sm text-fg">{s.name} {st.note ? <span className="ml-1 text-xs text-faint">— {st.note}</span> : null}</div>
                      <div className="text-xs text-muted">{SOURCE_DETAIL[s.id] ?? s.publisher}</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-8 text-sm text-muted">Coverage information is temporarily unavailable.</p>
          )}
        </div>
      </section>

      <section id="industries" className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-2xl font-semibold tracking-tight">Built for companies exposed to government decisions</h2>
        <p className="mt-2 max-w-2xl text-sm text-muted">Deepest coverage for construction and real estate: housing programs, infrastructure, procurement, building codes, zoning-related policy, labour and environmental rules.</p>
        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {INDUSTRIES.map((i) => (
            <div key={i.slug} className="rounded-lg border border-line bg-ink-850 p-4">
              <div className="text-sm font-medium text-fg">{i.name}</div>
              <div className="mt-1 text-xs text-muted">{i.description}</div>
            </div>
          ))}
        </div>
      </section>

      <section id="plans" className="border-t border-line bg-ink-950">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <h2 className="text-2xl font-semibold tracking-tight">Plans</h2>
          <p className="mt-2 text-sm text-muted">Pricing is provided on request while we onboard early customers.</p>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {(Object.keys(PLANS) as PlanId[]).map((id) => {
              const p = PLANS[id];
              return (
                <div key={id} className="rounded-lg border border-line bg-ink-900 p-5">
                  <div className="text-base font-semibold">{p.label}</div>
                  <p className="mt-1 text-sm text-muted">{p.summary}</p>
                  <ul className="mt-4 space-y-1.5 text-sm text-fg-2">
                    {[`${p.maxMembers} user${p.maxMembers === 1 ? "" : "s"}`, `Up to ${p.industries} industr${p.industries === 1 ? "y" : "ies"}`, `${p.maxTrackedItems} tracked items`,
                      p.aiAnalysis ? "AI impact analysis with citations" : null, p.reports ? "Reports and PDF export" : null,
                      p.realtimeAlerts ? "Real-time and digest alerts" : "Daily and weekly digests"].filter(Boolean).map((f) => (
                      <li key={f} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-signal-green" />{f}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          <div className="mt-8"><ButtonLink href="/register" variant="primary">Create an account</ButtonLink></div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-8 text-xs text-faint">
          <div className="flex items-center gap-2"><Logo className="h-4 w-4" />{brand.product}</div>
          <p className="max-w-2xl">
            {brand.name} is an independent service and is not affiliated with the Government of Canada, the Government of Québec or the National Assembly.
            Information is sourced from official publications; AI analysis is not legal advice.
          </p>
        </div>
      </footer>
    </div>
  );
}

function Layer({ icon: Icon, tone, title, text }: { icon: typeof ShieldCheck; tone: string; title: string; text: string }) {
  return (
    <div className="rounded-lg border border-line bg-ink-900 p-3.5">
      <div className={`mb-1 flex items-center gap-2 text-sm font-medium ${tone}`}><Icon className="h-4 w-4" />{title}</div>
      <p className="text-xs leading-relaxed text-fg-2">{text}</p>
    </div>
  );
}
function Step({ icon: Icon, n, title, text }: { icon: typeof Radar; n: string; title: string; text: string }) {
  return (
    <div>
      <div className="mb-3 flex items-center gap-2"><span className="tabular text-xs text-faint">0{n}</span><Icon className="h-4 w-4 text-signal-blue" /></div>
      <div className="text-sm font-medium text-fg">{title}</div>
      <p className="mt-1 text-sm text-muted">{text}</p>
    </div>
  );
}
function Num({ n, l }: { n: number; l: string }) {
  return <div className="px-4 py-6 text-center"><div className="tabular text-3xl font-semibold">{n.toLocaleString("en-CA")}</div><div className="mt-1 text-xs text-muted">{l}</div></div>;
}
