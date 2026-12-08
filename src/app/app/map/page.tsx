import Link from "next/link";
import { requireOrg } from "@/lib/auth/session";
import { getMapData, type MapPin, type Priority } from "@/lib/queries";
import { FilterBar, Sel, readFilters, type SearchParams } from "@/components/app/filters";
import { JurisdictionBadge, PriorityBadge, TypeBadge } from "@/components/app/intel";
import { Badge, EmptyState, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { MAP_HEIGHT, MAP_WIDTH, PROVINCES, VIEWS, isMapView, project, type MapView } from "@/lib/geo/map";
import { placeById } from "@/lib/geo/places";
import { fmtDate, qs, sourceLabel } from "@/lib/format";
import { cn } from "@/lib/cn";

export const metadata = { title: "Map" };

const PERIODS = [["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last 12 months"], ["all", "All time"]] as const;
type Period = (typeof PERIODS)[number][0];

const PIN_COLOR: Record<Priority | "none", string> = {
  critical: "var(--color-signal-red)", high: "var(--color-signal-amber)", medium: "var(--color-signal-blue)",
  low: "var(--color-muted)", none: "var(--color-faint)",
};
const KIND_LABEL: Record<string, string> = {
  municipality: "Quebec municipality", mrc: "Regional county municipality (MRC)", region: "Quebec administrative region", city: "Populated place",
};
const PROVINCE_NAME = Object.fromEntries(PROVINCES.map((p) => [p.code, p.en]));

/** First day (YYYY-MM-DD) of a rolling period, or undefined for all time. */
function periodStart(period: Period): string | undefined {
  if (period === "all") return undefined;
  return new Date(Date.now() - Number(period) * 86_400_000).toISOString().slice(0, 10);
}

/** Provinces whose own government Northline monitors (beyond federal coverage, which is national). */
const PROVINCIALLY_COVERED = new Set(["CA-QC"]);

export default async function MapPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireOrg();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const f = readFilters(sp);
  const view: MapView = isMapView(one("view")) ? (one("view") as MapView) : "canada";
  const periodParam = one("period");
  const period: Period = PERIODS.some(([p]) => p === periodParam) ? (periodParam as Period) : "90";
  const from = periodStart(period);
  const filters = { q: f.q, jurisdiction: f.jurisdiction, industry: f.industry, topic: f.topic, priority: f.priority, type: f.type, from };
  const selected = one("place");

  const data = await getMapData(ctx.user.userId, ctx.org.id, filters, selected);
  const base = { q: f.q, jurisdiction: f.jurisdiction, industry: f.industry, topic: f.topic, priority: f.priority, type: f.type, period: period === "90" ? undefined : period };
  const href = (extra: Record<string, string | undefined>) => "/app/map" + qs({ ...base, view: view === "canada" ? undefined : view, place: selected, ...extra });

  const [vx, vy, vw, vh] = VIEWS[view].box;
  const k = vw / MAP_WIDTH; // map units per screen unit at this zoom
  const pins = data.pins.map((p) => ({ ...p, xy: project(p.lon, p.lat) }));
  const inView = (p: (typeof pins)[number]) => p.xy[0] >= vx && p.xy[0] <= vx + vw && p.xy[1] >= vy && p.xy[1] <= vy + vh;
  const visible = pins.filter(inView);
  const radius = (n: number) => (3 + 2.4 * Math.sqrt(n)) * k;
  const labels = placeLabels(visible, selected, view === "canada" ? 10 : 16, k, radius);
  const selectedPin = pins.find((p) => p.place_id === selected);

  const fed = data.byJurisdiction.find((j) => j.jurisdiction_code === "CA");
  const qc = data.byJurisdiction.find((j) => j.jurisdiction_code === "CA-QC");
  const periodLabel = PERIODS.find(([p]) => p === period)![1].toLowerCase();

  return (
    <>
      <PageHeader
        title="Map"
        description="Places named in the official text of monitored federal and Quebec developments: datelines, municipalities, project sites and funding recipients. A pin means the text names that place, not that the measure applies only there."
      />
      <FilterBar
        action="/app/map"
        f={f}
        fields={["q", "jurisdiction", "industry", "topic", "priority", "type"]}
        hidden={view === "canada" ? undefined : { view }}
        extra={<Sel label="Period" name="period" value={period} placeholder="Last 90 days" options={PERIODS.filter(([p]) => p !== "90").map(([p, l]) => [p, l])} />}
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          <Panel>
            <PanelHeader
              title="Places named"
              description={`${visible.length.toLocaleString("en-CA")} place${visible.length === 1 ? "" : "s"} in this view · ${periodLabel}`}
              actions={
                <div className="flex rounded-md border border-line-strong p-0.5 text-xs" role="group" aria-label="Map view">
                  {(Object.keys(VIEWS) as MapView[]).map((v) => (
                    <Link
                      key={v}
                      href={href({ view: v === "canada" ? undefined : v })}
                      aria-current={v === view ? "page" : undefined}
                      className={cn("rounded px-2.5 py-1", v === view ? "bg-ink-700 text-fg" : "text-muted hover:text-fg")}
                    >
                      {VIEWS[v].label}
                    </Link>
                  ))}
                </div>
              }
            />
            <div className="p-2">
              <svg
                viewBox={`${vx} ${vy} ${vw} ${vh}`}
                className="h-auto w-full"
                style={{ aspectRatio: `${MAP_WIDTH} / ${MAP_HEIGHT}` }}
                role="img"
                aria-labelledby="map-title map-desc"
              >
                <title id="map-title">Map of places named in monitored developments</title>
                <desc id="map-desc">
                  {`${visible.length} places in view. Quebec is shaded as provincially monitored; other provinces are hatched because their provincial governments are not monitored. The list of places below the map has the same information.`}
                </desc>
                <defs>
                  <pattern id="hatch" patternUnits="userSpaceOnUse" width={6 * k} height={6 * k} patternTransform="rotate(45)">
                    <line x1="0" y1="0" x2="0" y2={6 * k} stroke="var(--color-line)" strokeWidth={1.2 * k} />
                  </pattern>
                </defs>
                <rect x={vx} y={vy} width={vw} height={vh} fill="var(--color-ink-950)" />
                {PROVINCES.map((p) => {
                  const covered = PROVINCIALLY_COVERED.has(p.code);
                  return (
                    <g key={p.code}>
                      <path d={p.d} fill={covered ? "color-mix(in srgb, var(--color-signal-blue) 14%, var(--color-ink-850))" : "var(--color-ink-850)"} />
                      {covered ? null : <path d={p.d} fill="url(#hatch)" />}
                      <path
                        d={p.d}
                        fill="none"
                        stroke={covered ? "color-mix(in srgb, var(--color-signal-blue) 55%, transparent)" : "var(--color-line-strong)"}
                        strokeWidth={0.8}
                        vectorEffect="non-scaling-stroke"
                      >
                        <title>{`${p.en}${covered ? " — federal and provincial developments monitored" : " — provincial government not monitored; federal developments apply"}`}</title>
                      </path>
                    </g>
                  );
                })}
                {view === "canada"
                  ? PROVINCES.map((p) => (
                      <text key={p.code} x={p.centroid[0]} y={p.centroid[1]} textAnchor="middle" fontSize={11} fill="var(--color-faint)" className="pointer-events-none select-none font-mono">
                        {p.abbr}
                      </text>
                    ))
                  : null}
                {pins.map((p) => {
                  const r = radius(p.n);
                  const isSel = p.place_id === selected;
                  return (
                    <Link key={p.place_id} href={href({ place: p.place_id })} className="map-pin" aria-label={`${p.place_name}, ${PROVINCE_NAME[p.province_code] ?? p.province_code}: ${p.n} development${p.n === 1 ? "" : "s"}`}>
                      <circle
                        cx={p.xy[0]} cy={p.xy[1]} r={r}
                        fill={PIN_COLOR[p.top ?? "none"]} fillOpacity={0.78}
                        stroke={isSel ? "var(--color-fg)" : "var(--color-ink-950)"} strokeWidth={isSel ? 2 : 1}
                        vectorEffect="non-scaling-stroke"
                      >
                        <title>{`${p.place_name} (${PROVINCE_NAME[p.province_code] ?? p.province_code}) — ${p.n} development${p.n === 1 ? "" : "s"}`}</title>
                      </circle>
                    </Link>
                  );
                })}
                {labels.map(({ p, x, y }) => (
                  <text
                    key={`l-${p.place_id}`}
                    x={x} y={y}
                    fontSize={11 * k} fill="var(--color-fg-2)"
                    stroke="var(--color-ink-950)" strokeWidth={3 * k} paintOrder="stroke"
                    className="pointer-events-none select-none"
                  >
                    {p.place_name}
                  </text>
                ))}
              </svg>
            </div>
            <Legend />
          </Panel>

          <div className="grid gap-4 md:grid-cols-2">
            <CoverageCard
              title="Federal developments apply across Canada"
              total={fed?.n ?? 0} withPlace={fed?.with_place ?? 0} periodLabel={periodLabel}
              link={"/app/intelligence" + qs({ jurisdiction: "CA", from })}
              note="Most federal measures are national and name no place. Only those whose text names one appear on the map."
              hidden={!!f.jurisdiction && f.jurisdiction !== "CA"}
            />
            <CoverageCard
              title="Quebec developments"
              total={qc?.n ?? 0} withPlace={qc?.with_place ?? 0} periodLabel={periodLabel}
              link={"/app/intelligence" + qs({ jurisdiction: "CA-QC", from })}
              note="Quebec bills, regulations, Gazette notices and government news. Municipal governments are not monitored directly; a municipality appears when provincial text names it."
              hidden={!!f.jurisdiction && f.jurisdiction !== "CA-QC"}
            />
          </div>

          <Panel>
            <PanelHeader title="All places" description="The same information as the map, as a table" />
            {pins.length ? (
              <div className="max-h-[420px] overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-ink-850 text-left text-[11px] uppercase tracking-[0.06em] text-muted">
                    <tr><th className="px-4 py-2 font-medium">Place</th><th className="px-2 py-2 font-medium">Province</th><th className="px-2 py-2 text-right font-medium">Developments</th><th className="px-4 py-2 font-medium">Highest priority</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {pins.map((p) => (
                      <tr key={p.place_id} className={cn(p.place_id === selected && "bg-ink-800")}>
                        <td className="px-4 py-1.5"><Link href={href({ place: p.place_id })} className="text-fg hover:text-signal-blue">{p.place_name}</Link> <span className="text-xs text-faint">{KIND_LABEL[p.place_kind] ?? p.place_kind}</span></td>
                        <td className="px-2 py-1.5 text-fg-2">{PROVINCE_NAME[p.province_code] ?? p.province_code}</td>
                        <td className="tabular px-2 py-1.5 text-right text-fg-2">{p.n}</td>
                        <td className="px-4 py-1.5"><PriorityBadge priority={p.top} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No developments in this period name a place">Try a longer period or remove a filter.</EmptyState>
            )}
          </Panel>
        </div>

        <aside className="space-y-6">
          {selected ? (
            <SelectedPlace
              placeId={selected} pin={selectedPin} data={data.place}
              clearHref={href({ place: undefined })}
            />
          ) : (
            <Panel>
              <PanelHeader title="Most named in this view" description="Select a pin or a place to see the developments and the passage that names it" />
              {visible.length ? (
                <ul className="divide-y divide-line">
                  {visible.slice(0, 15).map((p) => (
                    <li key={p.place_id}>
                      <Link href={href({ place: p.place_id })} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-ink-800/60">
                        <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: PIN_COLOR[p.top ?? "none"] }} />
                        <span className="min-w-0 flex-1 truncate text-fg">{p.place_name} <span className="text-xs text-faint">{PROVINCE_NAME[p.province_code]}</span></span>
                        <span className="tabular text-xs text-muted">{p.n}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="No places in this view">Try another view, a longer period or fewer filters.</EmptyState>
              )}
            </Panel>
          )}
          <Panel>
            <PanelHeader title="How places are found" />
            <div className="space-y-2 px-4 py-3 text-xs leading-relaxed text-muted">
              <p>Places come only from the official text: datelines (&ldquo;December 4, 2026 – Abbotsford, British Columbia&rdquo;), municipal designations (&ldquo;Ville de Laval&rdquo;, &ldquo;MRC du Domaine-du-Roy&rdquo;), &ldquo;Place, Province&rdquo; pairs, and a short list of large cities. A name shared by several places is skipped rather than guessed.</p>
              <p>Datelines from Ottawa, Gatineau and Québec City are not shown: they say where a department issued a release, not where the measure applies. Mailing addresses and signing lines are skipped too.</p>
              <p>Every place keeps the passage it came from. Matching is automatic and can be wrong; check the passage before relying on it.</p>
            </div>
          </Panel>
        </aside>
      </div>

      <p className="mt-6 text-[11px] leading-relaxed text-faint">
        Boundaries: Natural Earth (public domain), simplified. Quebec municipalities, MRCs and regions: Institut de la statistique du Québec, &ldquo;Code géographique — territoires&rdquo; (CC BY 4.0); positions are centres weighted by address counts. Other places: GeoNames (CC BY 4.0). Positions are approximate and for orientation only.
      </p>
    </>
  );
}

/**
 * Greedy label placement: the selected place first, then by number of developments; a label
 * that would overlap one already placed is dropped (the pin keeps its tooltip and table row).
 */
function placeLabels<P extends { place_id: string; place_name: string; n: number; xy: [number, number] }>(
  pins: P[], selected: string | undefined, max: number, k: number, radius: (n: number) => number,
): { p: P; x: number; y: number }[] {
  const order = [...pins.filter((p) => p.place_id === selected), ...pins.filter((p) => p.place_id !== selected)];
  const placed: { p: P; x: number; y: number; box: [number, number, number, number] }[] = [];
  for (const p of order) {
    if (placed.length >= max) break;
    const w = p.place_name.length * 6.1 * k, h = 11 * k, r = radius(p.n);
    // Right of the pin, else left of it.
    for (const side of [1, -1]) {
      const x = side > 0 ? p.xy[0] + r + 2 * k : p.xy[0] - r - 2 * k - w;
      const box: [number, number, number, number] = [x, p.xy[1] - 8 * k, w, h];
      const clash = placed.some((q) => box[0] < q.box[0] + q.box[2] && q.box[0] < box[0] + box[2] && box[1] < q.box[1] + q.box[3] && q.box[1] < box[1] + box[3]);
      if (!clash) { placed.push({ p, x, y: p.xy[1] + 3.5 * k, box }); break; }
    }
  }
  return placed.map(({ p, x, y }) => ({ p, x, y }));
}

function Legend() {
  const items: [string, string][] = [["critical", "Critical"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]];
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line px-4 py-2.5 text-xs text-muted">
      <span className="text-faint">Pin colour: highest priority for your profile</span>
      {items.map(([k, l]) => (
        <span key={k} className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: PIN_COLOR[k as Priority] }} />{l}</span>
      ))}
      <span className="text-faint">Size: number of developments</span>
      <span className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-4 rounded-sm border border-signal-blue/50 bg-signal-blue/15" />Federal + Quebec monitored</span>
      <span className="flex items-center gap-1.5">
        <svg aria-hidden width="16" height="12"><defs><pattern id="hatch-legend" patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke="var(--color-line-strong)" strokeWidth="1.5" /></pattern></defs><rect width="16" height="12" rx="2" fill="url(#hatch-legend)" stroke="var(--color-line-strong)" /></svg>
        Federal only (provincial government not monitored)
      </span>
    </div>
  );
}

function CoverageCard({ title, total, withPlace, periodLabel, link, note, hidden }: { title: string; total: number; withPlace: number; periodLabel: string; link: string; note: string; hidden: boolean }) {
  if (hidden) return null;
  return (
    <Panel className="px-4 py-3">
      <div className="text-[13px] font-semibold text-fg-2">{title}</div>
      <div className="mt-1 text-sm text-fg">
        <span className="tabular text-lg font-semibold">{total.toLocaleString("en-CA")}</span> <span className="text-muted">matching, {periodLabel}</span>
        <span className="text-muted"> · </span>
        <span className="tabular">{withPlace.toLocaleString("en-CA")}</span> <span className="text-muted">name a place</span>
      </div>
      <p className="mt-1.5 text-xs text-muted">{note}</p>
      <Link href={link} className="mt-2 inline-block text-xs text-signal-blue hover:underline">Open in the feed →</Link>
    </Panel>
  );
}

function SelectedPlace({ placeId, pin, data, clearHref }: {
  placeId: string; pin: MapPin | undefined;
  data: Awaited<ReturnType<typeof getMapData>>["place"]; clearHref: string;
}) {
  const place = placeById(placeId);
  const name = pin?.place_name ?? place?.name;
  if (!name) {
    return (
      <Panel>
        <EmptyState title="Unknown place" action={<Link href={clearHref} className="text-xs text-signal-blue hover:underline">Back to the map</Link>} />
      </Panel>
    );
  }
  const items = data?.items ?? [];
  const mention = new Map((data?.mentions ?? []).map((m) => [m.development_id, m]));
  const where = [place?.kind === "municipality" && place.mrc ? `MRC ${place.mrc}` : null, place?.region ?? null, PROVINCE_NAME[pin?.province_code ?? place?.province ?? ""]].filter(Boolean);
  return (
    <Panel>
      <PanelHeader
        title={name}
        description={`${KIND_LABEL[pin?.place_kind ?? place?.kind ?? ""] ?? ""}${where.length ? " · " + where.join(" · ") : ""}`}
        actions={<Link href={clearHref} className="text-xs text-muted hover:text-fg">Clear</Link>}
      />
      {items.length ? (
        <ul className="divide-y divide-line">
          {items.map((i) => {
            const m = mention.get(i.id);
            return (
              <li key={i.id} className="px-4 py-3">
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  <PriorityBadge priority={i.priority} />
                  <JurisdictionBadge code={i.jurisdiction_code} />
                  <TypeBadge type={i.type} />
                </div>
                <Link href={`/app/developments/${i.id}`} className="block text-sm font-medium leading-snug text-fg hover:text-signal-blue">{i.title}</Link>
                <div className="mt-0.5 text-xs text-muted">{sourceLabel(i.source_id)} · {fmtDate(i.activity_at)}</div>
                {m ? (
                  <blockquote className="mt-2 border-l-2 border-line-strong pl-2.5 text-xs leading-relaxed text-fg-2">
                    <Badge tone={m.mention === "dateline" ? "blue" : "neutral"} className="mr-1.5">{m.mention === "dateline" ? "Dateline" : "Named in text"}</Badge>
                    {m.evidence}
                  </blockquote>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title="No matching developments name this place">Try a longer period or fewer filters.</EmptyState>
      )}
    </Panel>
  );
}
