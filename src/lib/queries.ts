/**
 * Read models for the application. All functions run under the caller's identity
 * (withUser → RLS), so organization data can never leak across tenants.
 */
import { withUser, type Tx } from "./db";
import type { Reason } from "./scoring";

export type Priority = "critical" | "high" | "medium" | "low";

export interface FeedFilters {
  q?: string;
  jurisdiction?: string;
  industry?: string;
  topic?: string;
  priority?: string;
  type?: string;
  from?: string;
  to?: string;
  sort?: "relevance" | "recent";
  status?: string;
  onlyRelevant?: boolean;
  ids?: string[];
}

export interface FeedItem {
  id: string;
  type: string;
  title: string;
  title_alt: string | null;
  summary: string | null;
  jurisdiction_code: string;
  institution_name: string | null;
  status: string | null;
  status_label: string | null;
  source_id: string;
  source_url: string;
  activity_at: Date | null;
  published_at: Date | null;
  deadline_at: Date | null;
  effective_at: Date | null;
  topics: string[];
  industries: string[];
  significance: number;
  is_demo: boolean;
  score: number | null;
  priority: Priority | null;
  reasons: Reason[] | null;
  saved: boolean;
  tracked: boolean;
  has_analysis: boolean;
  bill_number: string | null;
}

const ACTIVITY = "coalesce(d.source_updated_at, d.published_at, d.first_seen_at)";

function filtersSql(tx: Tx, f: FeedFilters) {
  const parts = [tx`not d.is_demo`];
  if (f.ids) parts.push(tx`d.id = any(${f.ids})`);
  if (f.q?.trim()) {
    const q = f.q.trim().slice(0, 200);
    parts.push(tx`(d.search @@ websearch_to_tsquery('simple', public.immutable_unaccent(${q}))
      or public.immutable_unaccent(d.title) ilike public.immutable_unaccent(${"%" + q.replace(/[%_\\]/g, "") + "%"}))`);
  }
  if (f.jurisdiction) parts.push(tx`d.jurisdiction_code = ${f.jurisdiction}`);
  if (f.industry) parts.push(tx`${f.industry} = any(d.industries)`);
  if (f.topic) parts.push(tx`${f.topic} = any(d.topics)`);
  if (f.type) parts.push(f.type === "regulatory" ? tx`d.type in ('regulation_proposed','regulation_final','consultation','order','notice')` : tx`d.type = ${f.type}`);
  if (f.status) parts.push(tx`d.status = ${f.status}`);
  if (f.priority) parts.push(tx`r.priority = ${f.priority}`);
  if (f.onlyRelevant) parts.push(tx`r.priority in ('critical','high','medium')`);
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) parts.push(tx`${tx.unsafe(ACTIVITY)} >= ${f.from}::date`);
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) parts.push(tx`${tx.unsafe(ACTIVITY)} < (${f.to}::date + 1)`);
  return parts.reduce((acc, p, i) => (i === 0 ? p : tx`${acc} and ${p}`));
}

function feedSelect(tx: Tx, orgId: string, userId: string) {
  return tx`
    select d.id, d.type, d.title, d.title_alt, d.summary, d.jurisdiction_code, d.institution_name, d.status, d.status_label,
      d.source_id, d.source_url, ${tx.unsafe(ACTIVITY)} as activity_at, d.published_at, d.deadline_at, d.effective_at,
      d.topics, d.industries, d.significance, d.is_demo, r.score, r.priority, r.reasons,
      exists (select 1 from public.saved_developments s where s.development_id = d.id and s.organization_id = ${orgId} and s.user_id = ${userId}) as saved,
      exists (select 1 from public.tracked_items t where t.development_id = d.id and t.organization_id = ${orgId}) as tracked,
      exists (select 1 from public.ai_analyses a where a.development_id = d.id and a.status = 'completed') as has_analysis,
      l.bill_number
    from public.developments d
    left join public.relevance_scores r on r.development_id = d.id and r.organization_id = ${orgId}
    left join public.legislation l on l.development_id = d.id`;
}

export async function getFeed(userId: string, orgId: string, f: FeedFilters, page = 1, pageSize = 25) {
  return withUser(userId, async (tx) => {
    const where = filtersSql(tx, f);
    const order = f.sort === "recent"
      ? tx`order by ${tx.unsafe(ACTIVITY)} desc nulls last`
      : tx`order by coalesce(r.score, 0) desc, ${tx.unsafe(ACTIVITY)} desc nulls last`;
    const items = await tx<FeedItem[]>`${feedSelect(tx, orgId, userId)} where ${where} ${order}
      limit ${pageSize} offset ${(page - 1) * pageSize}`;
    const [{ count }] = await tx`select count(*)::int as count from public.developments d
      left join public.relevance_scores r on r.development_id = d.id and r.organization_id = ${orgId} where ${where}`;
    return { items, total: count as number, page, pageSize };
  });
}

export async function getDashboard(userId: string, orgId: string) {
  return withUser(userId, async (tx) => {
    const base = feedSelect(tx, orgId, userId);
    const recent = tx`${tx.unsafe(ACTIVITY)} > now() - interval '45 days'`;
    const important = await tx<FeedItem[]>`${base} where not d.is_demo and r.priority in ('critical','high') and ${recent}
      order by r.score desc, ${tx.unsafe(ACTIVITY)} desc limit 8`;
    const latest = await tx<FeedItem[]>`${base} where not d.is_demo and r.priority in ('critical','high','medium')
      order by ${tx.unsafe(ACTIVITY)} desc nulls last limit 10`;
    const legislative = await tx`
      select c.id as change_id, c.detected_at, c.summary as change_summary, c.change_type, d.id, d.title, d.jurisdiction_code,
             d.status, d.status_label, l.bill_number, r.priority
      from public.development_changes c
      join public.developments d on d.id = c.development_id
      join public.legislation l on l.development_id = d.id
      left join public.relevance_scores r on r.development_id = d.id and r.organization_id = ${orgId}
      where c.change_type in ('status','stage') and (r.priority is null or r.priority <> 'low')
      order by c.detected_at desc limit 8`;
    const legislativeActivity = await tx<FeedItem[]>`${base} where d.type = 'bill' and not d.is_demo
      and r.priority in ('critical','high','medium') and d.status not in ('defeated','not_proceeded','died_on_order_paper','pro_forma')
      order by d.source_updated_at desc nulls last limit 8`;
    const regulatory = await tx<FeedItem[]>`${base} where d.type in ('regulation_proposed','regulation_final','consultation') and not d.is_demo
      and coalesce(r.priority,'low') <> 'low' order by ${tx.unsafe(ACTIVITY)} desc nulls last limit 8`;
    const deadlines = await tx<FeedItem[]>`${base} where d.deadline_at > now() and not d.is_demo
      order by (coalesce(r.priority,'low') = 'low'), d.deadline_at asc limit 8`;
    const effective = await tx<FeedItem[]>`${base} where d.effective_at > now() - interval '7 days' and not d.is_demo
      and coalesce(r.priority,'low') <> 'low' order by d.effective_at asc limit 6`;
    const tracked = await tx`
      select d.id, d.title, d.status_label, d.last_changed_at, d.jurisdiction_code, d.type,
             (select summary from public.development_changes c where c.development_id = d.id order by detected_at desc limit 1) as last_change
      from public.tracked_items t join public.developments d on d.id = t.development_id
      where t.organization_id = ${orgId} and t.kind = 'development'
      order by d.last_changed_at desc limit 8`;
    const saved = await tx<FeedItem[]>`${base} join public.saved_developments s on s.development_id = d.id
      and s.organization_id = ${orgId} and s.user_id = ${userId} order by s.created_at desc limit 6`;
    const [counts] = await tx`
      select count(*) filter (where r.priority = 'critical')::int as critical,
             count(*) filter (where r.priority = 'high')::int as high,
             count(*) filter (where r.priority = 'medium')::int as medium,
             count(*)::int as total
      from public.relevance_scores r join public.developments d on d.id = r.development_id
      where r.organization_id = ${orgId} and ${recent}`;
    const [{ open_deadlines }] = await tx`select count(*)::int as open_deadlines from public.developments d
      join public.relevance_scores r on r.development_id = d.id and r.organization_id = ${orgId}
      where d.deadline_at > now() and r.priority <> 'low'`;
    const [{ tracked_count }] = await tx`select count(*)::int as tracked_count from public.tracked_items where organization_id = ${orgId}`;
    return { important, latest, legislative, legislativeActivity, regulatory, deadlines, effective, tracked, saved, counts, openDeadlines: open_deadlines as number, trackedCount: tracked_count as number };
  });
}

export async function getDevelopment(userId: string, orgId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return withUser(userId, async (tx) => {
    const [item] = await tx<(FeedItem & Record<string, unknown>)[]>`
      ${feedSelect(tx, orgId, userId)} where d.id = ${id}`;
    if (!item) return null;
    const [full] = await tx`
      select d.body_text, d.first_seen_at, d.last_retrieved_at, d.last_changed_at, d.source_updated_at, d.version, d.content_hash,
             d.classification, d.significance_reasons, d.language, s.name as source_name, s.publisher, j.name as jurisdiction_name
      from public.developments d join public.sources s on s.id = d.source_id join public.jurisdictions j on j.code = d.jurisdiction_code
      where d.id = ${id}`;
    const [legislation] = await tx`select * from public.legislation where development_id = ${id}`;
    const [regulatory] = await tx`select * from public.regulatory_items where development_id = ${id}`;
    const events = await tx`select occurred_at, label, chamber, detail, url from public.development_events where development_id = ${id} order by occurred_at asc`;
    const references = await tx`select label, url, kind from public.development_references where development_id = ${id} order by kind = 'source' desc, label`;
    const changes = await tx`select detected_at, change_type, summary from public.development_changes where development_id = ${id} order by detected_at desc limit 20`;
    const [analysis] = await tx`select * from public.ai_analyses where development_id = ${id} order by version desc limit 1`;
    const related = await tx<FeedItem[]>`
      ${feedSelect(tx, orgId, userId)}
      where d.id <> ${id} and not d.is_demo and d.topics && ${item.topics.length ? item.topics : ["__none__"]}
        and d.jurisdiction_code = ${item.jurisdiction_code}
      order by coalesce(r.score,0) desc, ${tx.unsafe(ACTIVITY)} desc nulls last limit 6`;
    const places = await tx<{ place_id: string; place_name: string; place_kind: string; province_code: string; mention: "dateline" | "named"; evidence: string }[]>`
      select place_id, place_name, place_kind, province_code, mention, evidence from public.development_places
      where development_id = ${id} order by mention = 'dateline' desc, place_name`;
    // Draft ↔ final links (Gazette officielle du Québec), see src/lib/ingestion/links.ts.
    const versions = await tx<{ id: string; relation: "earlier_draft" | "later_version"; title: string; type: string; issue_date: string | null; gazette_page: number | null }[]>`
      select d.id, rel.relation, d.title, d.type, r.issue_date, r.gazette_page
      from public.development_relations rel
      join public.developments d on d.id = rel.related_id
      left join public.regulatory_items r on r.development_id = d.id
      where rel.development_id = ${id} and rel.relation in ('earlier_draft', 'later_version') and not d.is_demo
      order by r.issue_date`;
    return { item, full, legislation, regulatory, events, references, changes, analysis, related, places, versions };
  });
}

export async function getLegislation(userId: string, orgId: string, f: FeedFilters & { tracked?: boolean; government?: boolean }, page = 1) {
  return withUser(userId, async (tx) => {
    const parts = [tx`d.type = 'bill'`, filtersSql(tx, f)];
    if (f.tracked) parts.push(tx`exists (select 1 from public.tracked_items t where t.development_id = d.id and t.organization_id = ${orgId})`);
    if (f.government) parts.push(tx`l.is_government_bill`);
    const where = parts.reduce((a, p) => tx`${a} and ${p}`);
    const order = f.sort === "recent" ? tx`order by d.source_updated_at desc nulls last` : tx`order by coalesce(r.score,0) desc, d.source_updated_at desc nulls last`;
    const items = await tx`
      select d.id, d.title, d.title_alt, d.jurisdiction_code, d.status, d.status_label, d.source_url, d.source_updated_at,
             d.effective_at, r.priority, r.score, l.bill_number, l.legislature, l.stage, l.sponsor, l.is_government_bill,
             l.royal_assent_at, l.parliament, l.session, l.statute_reference,
             exists (select 1 from public.tracked_items t where t.development_id = d.id and t.organization_id = ${orgId}) as tracked
      from public.developments d join public.legislation l on l.development_id = d.id
      left join public.relevance_scores r on r.development_id = d.id and r.organization_id = ${orgId}
      where ${where} ${order} limit 40 offset ${(page - 1) * 40}`;
    const [{ count }] = await tx`select count(*)::int as count from public.developments d join public.legislation l on l.development_id = d.id
      left join public.relevance_scores r on r.development_id = d.id and r.organization_id = ${orgId} where ${where}`;
    const statusCounts = await tx`select l.status, count(*)::int as n from public.legislation l join public.developments d on d.id = l.development_id
      where ${f.jurisdiction ? tx`d.jurisdiction_code = ${f.jurisdiction}` : tx`true`} group by 1`;
    return { items, total: count as number, statusCounts };
  });
}

export async function getUnreadCount(userId: string, orgId: string): Promise<number> {
  return withUser(userId, async (tx) => {
    const [r] = await tx`select count(*)::int as n from public.notifications where user_id = ${userId} and organization_id = ${orgId} and read_at is null`;
    return r.n as number;
  });
}

export interface SourceHealth {
  id: string; name: string; jurisdiction_code: string; publisher: string; kind: string; homepage_url: string;
  description: string | null; refresh_minutes: number; enabled: boolean; connection_status: string;
  last_run_at: Date | null; last_success_at: Date | null; last_error: string | null; consecutive_failures: number; record_count: number;
}

export async function getSources(userId: string): Promise<SourceHealth[]> {
  return withUser(userId, (tx) => tx<SourceHealth[]>`
    select s.id, s.name, s.jurisdiction_code, s.publisher, s.kind, s.homepage_url, s.description, s.refresh_minutes, s.enabled,
           s.connection_status, s.last_run_at, s.last_success_at, s.last_error, s.consecutive_failures,
           (select count(*)::int from public.developments d where d.source_id = s.id) as record_count
    from public.sources s order by s.jurisdiction_code, (s.connection_status = 'planned'), s.name`);
}

export async function getRecentRuns(userId: string, limit = 30) {
  return withUser(userId, (tx) => tx`
    select r.id, r.source_id, r.trigger, r.started_at, r.finished_at, r.status, r.fetched, r.created, r.updated, r.unchanged,
           r.error_count, r.errors, r.duration_ms
    from public.ingestion_runs r order by r.started_at desc limit ${limit}`);
}

// ---------------------------------------------------------------------------------------
// Map: places named in developments (development_places, see src/lib/geo/places.ts).

export interface MapPin {
  place_id: string; place_name: string; place_kind: string; province_code: string;
  lat: number; lon: number; n: number; datelines: number;
  /** Highest priority for this organization among the developments naming the place. */
  top: Priority | null;
}
export interface PlaceMentionRow { development_id: string; mention: "dateline" | "named"; evidence: string }

const PRIORITY_RANK = `case r.priority when 'critical' then 1 when 'high' then 2 when 'medium' then 3 when 'low' then 4 else 5 end`;

export async function getMapData(userId: string, orgId: string, f: FeedFilters, placeId?: string) {
  return withUser(userId, async (tx) => {
    const where = filtersSql(tx, f);
    const pins = await tx<(Omit<MapPin, "top"> & { rank: number })[]>`
      select p.place_id, p.place_name, p.place_kind, p.province_code, p.lat, p.lon,
        count(distinct d.id)::int as n,
        count(distinct d.id) filter (where p.mention = 'dateline')::int as datelines,
        min(${tx.unsafe(PRIORITY_RANK)})::int as rank
      from public.development_places p
      join public.developments d on d.id = p.development_id
      left join public.relevance_scores r on r.development_id = d.id and r.organization_id = ${orgId}
      where ${where}
      group by p.place_id, p.place_name, p.place_kind, p.province_code, p.lat, p.lon
      order by n desc, rank, p.place_name`;
    const byJurisdiction = await tx<{ jurisdiction_code: string; n: number; with_place: number }[]>`
      select d.jurisdiction_code, count(*)::int as n,
        count(*) filter (where exists (select 1 from public.development_places p where p.development_id = d.id))::int as with_place
      from public.developments d
      left join public.relevance_scores r on r.development_id = d.id and r.organization_id = ${orgId}
      where ${where} group by d.jurisdiction_code`;
    let place: { items: FeedItem[]; mentions: PlaceMentionRow[] } | null = null;
    if (placeId && /^[a-z0-9-]{3,80}$/.test(placeId)) {
      const items = await tx<FeedItem[]>`
        ${feedSelect(tx, orgId, userId)}
        where ${where} and exists (select 1 from public.development_places p where p.development_id = d.id and p.place_id = ${placeId})
        order by coalesce(r.score, 0) desc, ${tx.unsafe(ACTIVITY)} desc nulls last limit 50`;
      const mentions = items.length
        ? await tx<PlaceMentionRow[]>`select development_id, mention, evidence from public.development_places
            where place_id = ${placeId} and development_id = any(${items.map((i) => i.id)})`
        : [];
      place = { items, mentions };
    }
    const RANKS: (Priority | null)[] = [null, "critical", "high", "medium", "low", null];
    return {
      pins: pins.map(({ rank, ...p }) => ({ ...p, lat: Number(p.lat), lon: Number(p.lon), top: RANKS[rank] ?? null })) as MapPin[],
      byJurisdiction,
      place,
    };
  });
}

