/**
 * Alert generation and email delivery.
 *
 * 1. generateNotifications(): turns unprocessed development_changes into per-user
 *    notifications. A change produces an alert for an organization when the item is
 *    on its watchlist, matches a tracked topic/keyword, or its relevance priority
 *    meets the member's minimum. Every notification has a dedupe_key protected by a
 *    unique index, so re-running never produces duplicates.
 * 2. deadlineReminders(): one reminder per item when a comment deadline is ≤ 7 days away.
 * 3. savedSearchAlerts(): new items matching saved searches with alerts enabled.
 * 4. deliverEmails(): real-time emails and daily/weekly digests via the outbox.
 */
import { adminDb } from "./db";
import { matchKeywords } from "./classify";
import { emailLayout, escapeHtml, sendEmail } from "./email";
import type { Priority } from "./queries";

const RANK: Record<Priority, number> = { critical: 4, high: 3, medium: 2, low: 1 };
const atLeast = (p: Priority, min: Priority) => RANK[p] >= RANK[min];
const maxP = (a: Priority, b: Priority): Priority => (RANK[a] >= RANK[b] ? a : b);

/** Items first published longer ago than this are not announced as "new" (avoids backfill floods). */
const NEW_ITEM_WINDOW_DAYS = 14;

type Kind = "new_bill" | "bill_status" | "new_regulation" | "announcement" | "consultation" | "deadline" | "tracked_change" | "saved_search";

interface PendingChange {
  change_id: string; development_id: string; change_type: string; summary: string; detected_at: Date;
  type: string; title: string; title_alt: string | null; summary_text: string | null; institution_name: string | null;
  topics: string[]; activity_at: Date | null;
}

interface Member { user_id: string; organization_id: string; in_app: boolean; min_priority: Priority; kinds: string[] }

export function kindFor(changeType: string, devType: string): Kind | null {
  if (changeType === "created") {
    if (devType === "bill") return "new_bill";
    if (devType === "consultation") return "consultation";
    if (devType === "announcement") return "announcement";
    if (devType.startsWith("regulation") || devType === "order" || devType === "notice") return "new_regulation";
    return null;
  }
  if (changeType === "status" || changeType === "stage") return devType === "bill" ? "bill_status" : "tracked_change";
  if (["deadline", "effective", "title", "content"].includes(changeType)) return "tracked_change";
  return null;
}

export async function generateNotifications(opts: { limit?: number } = {}): Promise<{ changes: number; created: number }> {
  const sql = adminDb();
  const changes = await sql<PendingChange[]>`
    select c.id as change_id, c.development_id, c.change_type, c.summary, c.detected_at,
           d.type, d.title, d.title_alt, d.summary as summary_text, d.institution_name, d.topics,
           coalesce(d.source_updated_at, d.published_at, d.first_seen_at) as activity_at
    from public.development_changes c join public.developments d on d.id = c.development_id
    where not c.notified and not d.is_demo
    order by c.detected_at asc limit ${opts.limit ?? 5000}`;
  if (!changes.length) return { changes: 0, created: 0 };

  const orgs = await sql<{ id: string; created_at: Date }[]>`select id, created_at from public.organizations`;
  const members = await sql<Member[]>`
    select m.user_id, m.organization_id, coalesce(p.in_app, true) as in_app,
           coalesce(p.min_priority, 'medium') as min_priority,
           coalesce(p.kinds, array['new_bill','bill_status','new_regulation','announcement','consultation','deadline','tracked_change','saved_search']) as kinds
    from public.organization_members m
    left join public.notification_preferences p on p.user_id = m.user_id and p.organization_id = m.organization_id`;
  const tracked = await sql<{ organization_id: string; kind: string; development_id: string | null; value: string | null }[]>`
    select organization_id, kind, development_id, value from public.tracked_items`;
  const devIds = [...new Set(changes.map((c) => c.development_id))];
  const scores = await sql<{ organization_id: string; development_id: string; priority: Priority }[]>`
    select organization_id, development_id, priority from public.relevance_scores where development_id = any(${devIds})`;
  const scoreMap = new Map(scores.map((s) => [`${s.organization_id}:${s.development_id}`, s.priority]));

  const rows: { user_id: string; organization_id: string; development_id: string; kind: Kind; priority: Priority; title: string; body: string; dedupe_key: string; read_at: Date | null }[] = [];
  const now = Date.now();

  for (const c of changes) {
    const baseKind = kindFor(c.change_type, c.type);
    if (!baseKind) continue;
    const isOldNewItem = c.change_type === "created" && c.activity_at && now - new Date(c.activity_at).getTime() > NEW_ITEM_WINDOW_DAYS * 86400_000;
    for (const org of orgs) {
      if (new Date(c.detected_at) < new Date(org.created_at)) continue; // change predates the organization
      const orgTracked = tracked.filter((t) => t.organization_id === org.id);
      const onWatchlist = orgTracked.some((t) => t.kind === "development" && t.development_id === c.development_id);
      const topicHit = orgTracked.find((t) => t.kind === "topic" && c.topics.includes(t.value!));
      const kwHits = matchKeywords(orgTracked.filter((t) => t.kind === "keyword").map((t) => t.value!), {
        title: c.title, titleAlt: c.title_alt, summary: c.summary_text, institution: c.institution_name,
      });
      const relPriority = scoreMap.get(`${org.id}:${c.development_id}`) ?? "low";

      let kind: Kind = baseKind;
      let priority: Priority = relPriority;
      let why = "";
      if (onWatchlist) { kind = "tracked_change"; priority = maxP(relPriority, "high"); why = "On your watchlist"; }
      else if (isOldNewItem) continue;
      else if (baseKind === "tracked_change") continue; // minor field changes only matter for watched items
      else if (topicHit || kwHits.length) { priority = maxP(relPriority, "medium"); why = topicHit ? `Matches tracked topic` : `Matches tracked keyword “${kwHits[0]}”`; }

      for (const m of members.filter((x) => x.organization_id === org.id)) {
        if (!m.kinds.includes(kind)) continue;
        if (!onWatchlist && !atLeast(priority, m.min_priority)) continue;
        rows.push({
          user_id: m.user_id, organization_id: org.id, development_id: c.development_id, kind, priority,
          title: c.change_type === "created" ? c.title : `${c.title} — ${c.summary}`,
          body: [c.change_type === "created" ? c.summary : null, why || null].filter(Boolean).join(" · "),
          dedupe_key: c.change_type === "created" ? `new:${c.development_id}` : `chg:${c.change_id}`,
          read_at: m.in_app ? null : new Date(),
        });
      }
    }
  }

  let created = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const res = await sql`
      insert into public.notifications ${sql(chunk.map((r) => ({ ...r, title: r.title.slice(0, 500), body: r.body.slice(0, 1000) })), "user_id", "organization_id", "development_id", "kind", "priority", "title", "body", "dedupe_key", "read_at")}
      on conflict (user_id, organization_id, dedupe_key) do nothing returning 1`;
    created += res.length;
  }
  await sql`update public.development_changes set notified = true where id = any(${changes.map((c) => c.change_id)})`;
  return { changes: changes.length, created };
}

export async function deadlineReminders(): Promise<number> {
  const sql = adminDb();
  const res = await sql`
    insert into public.notifications (user_id, organization_id, development_id, kind, priority, title, body, dedupe_key, read_at)
    select m.user_id, m.organization_id, d.id, 'deadline',
           case when t.id is not null then public.greatest_priority(coalesce(r.priority,'low'), 'high') else r.priority end,
           left('Comment deadline ' || to_char(d.deadline_at at time zone 'America/Toronto', 'Mon DD, YYYY') || ': ' || d.title, 500),
           'Closes in ' || greatest(0, ceil(extract(epoch from d.deadline_at - now()) / 86400))::int || ' day(s)',
           'deadline:' || d.id || ':' || to_char(d.deadline_at, 'YYYYMMDD'),
           case when coalesce(p.in_app, true) then null else now() end
    from public.developments d
    join public.organization_members m on true
    left join public.relevance_scores r on r.organization_id = m.organization_id and r.development_id = d.id
    left join public.tracked_items t on t.organization_id = m.organization_id and t.development_id = d.id
    left join public.notification_preferences p on p.user_id = m.user_id and p.organization_id = m.organization_id
    where d.deadline_at between now() and now() + interval '7 days' and not d.is_demo
      and (t.id is not null or r.priority in ('critical','high','medium'))
      and 'deadline' = any(coalesce(p.kinds, array['deadline']))
      and (t.id is not null or public.priority_rank(r.priority) >= public.priority_rank(coalesce(p.min_priority, 'medium')))
    on conflict (user_id, organization_id, dedupe_key) do nothing
    returning 1`;
  return res.length;
}

export async function savedSearchAlerts(): Promise<number> {
  const sql = adminDb();
  const searches = await sql<{ id: string; user_id: string; organization_id: string; name: string; query: Record<string, string>; last_checked_at: Date }[]>`
    select s.id, s.user_id, s.organization_id, s.name, s.query, s.last_checked_at from public.saved_searches s where s.alerts_enabled`;
  let created = 0;
  for (const s of searches) {
    const q = s.query;
    const conds = [sql`d.first_seen_at > ${s.last_checked_at}`, sql`not d.is_demo`];
    if (q.q) conds.push(sql`(d.search @@ websearch_to_tsquery('simple', public.immutable_unaccent(${q.q}))
      or public.immutable_unaccent(d.title) ilike public.immutable_unaccent(${"%" + q.q.replace(/[%_\\]/g, "") + "%"}))`);
    if (q.jurisdiction) conds.push(sql`d.jurisdiction_code = ${q.jurisdiction}`);
    if (q.industry) conds.push(sql`${q.industry} = any(d.industries)`);
    if (q.topic) conds.push(sql`${q.topic} = any(d.topics)`);
    if (q.type) conds.push(q.type === "regulatory" ? sql`d.type in ('regulation_proposed','regulation_final','consultation','order','notice')` : sql`d.type = ${q.type}`);
    if (q.status) conds.push(sql`d.status = ${q.status}`);
    const where = conds.reduce((a, c) => sql`${a} and ${c}`);
    const checkedAt = new Date();
    const res = await sql`
      insert into public.notifications (user_id, organization_id, development_id, kind, priority, title, body, dedupe_key)
      select ${s.user_id}, ${s.organization_id}, d.id, 'saved_search', coalesce(r.priority, 'medium'), left(d.title, 500),
             ${`Matches your saved search “${s.name}”`}, 'ss:' || ${s.id}::text || ':' || d.id
      from public.developments d
      left join public.relevance_scores r on r.organization_id = ${s.organization_id} and r.development_id = d.id
      where ${where}
      order by d.first_seen_at desc limit 50
      on conflict (user_id, organization_id, dedupe_key) do nothing returning 1`;
    created += res.length;
    await sql`update public.saved_searches set last_checked_at = ${checkedAt} where id = ${s.id}`;
  }
  return created;
}

interface PendingEmail { id: string; title: string; body: string | null; priority: Priority; kind: string; development_id: string | null; created_at: Date }

function renderDigest(appUrl: string, orgName: string, items: PendingEmail[], heading: string) {
  const order = [...items].sort((a, b) => RANK[b.priority] - RANK[a.priority] || +new Date(b.created_at) - +new Date(a.created_at));
  const color: Record<Priority, string> = { critical: "#c0392b", high: "#b7791f", medium: "#2b6cb0", low: "#718096" };
  const html = emailLayout(heading, `
    <p style="font-size:13px;color:#4a5568;margin:0 0 16px">${escapeHtml(orgName)} · ${items.length} update${items.length === 1 ? "" : "s"}</p>
    ${order.map((n) => `
      <div style="padding:10px 0;border-top:1px solid #edf0f5">
        <div style="font-size:10px;font-weight:700;letter-spacing:.06em;color:${color[n.priority]};text-transform:uppercase">${n.priority}</div>
        <a href="${appUrl}/app/developments/${n.development_id ?? ""}" style="font-size:14px;color:#0b1220;text-decoration:none;font-weight:600">${escapeHtml(n.title)}</a>
        ${n.body ? `<div style="font-size:12px;color:#4a5568;margin-top:2px">${escapeHtml(n.body)}</div>` : ""}
      </div>`).join("")}
    <p style="margin-top:20px"><a href="${appUrl}/app/alerts" style="font-size:13px;color:#2b6cb0">Open all alerts</a></p>
    <p style="font-size:11px;color:#718096">Northline reports official government publications. AI analysis, where shown in the app, is not legal advice.</p>`);
  const text = `${heading}\n${orgName}\n\n` + order.map((n) => `[${n.priority.toUpperCase()}] ${n.title}\n${n.body ?? ""}\n${appUrl}/app/developments/${n.development_id ?? ""}`).join("\n\n");
  return { html, text };
}

export async function deliverEmails(now = new Date()): Promise<{ emails: number; notifications: number }> {
  const sql = adminDb();
  const appUrl = process.env.APP_URL ?? "http://localhost:3000";
  const recipients = await sql<{ user_id: string; organization_id: string; email: string; org_name: string; frequency: string; min_priority: Priority; last_digest_at: Date | null }[]>`
    select p.user_id, p.organization_id, u.email, o.name as org_name, p.frequency, p.min_priority, p.last_digest_at
    from public.notification_preferences p
    join public.profiles u on u.id = p.user_id
    join public.organizations o on o.id = p.organization_id
    join public.organization_members m on m.user_id = p.user_id and m.organization_id = p.organization_id
    where p.email_enabled and p.frequency <> 'off'`;
  let emails = 0, notified = 0;
  for (const r of recipients) {
    const dueMs = r.frequency === "weekly" ? 7 * 86400_000 : r.frequency === "daily" ? 86400_000 - 30 * 60_000 : 0;
    if (r.frequency !== "realtime" && r.last_digest_at && now.getTime() - new Date(r.last_digest_at).getTime() < dueMs) continue;
    const items = await sql<PendingEmail[]>`
      select id, title, body, priority, kind, development_id, created_at from public.notifications
      where user_id = ${r.user_id} and organization_id = ${r.organization_id} and emailed_at is null
        and public.priority_rank(priority) >= public.priority_rank(${r.min_priority})
        and created_at > now() - interval '14 days'
      order by created_at desc limit 60`;
    if (r.frequency !== "realtime") await sql`update public.notification_preferences set last_digest_at = ${now} where user_id = ${r.user_id} and organization_id = ${r.organization_id}`;
    if (!items.length) continue;
    const heading = r.frequency === "realtime" ? (items.length === 1 ? "New policy alert" : `${items.length} new policy alerts`)
      : r.frequency === "weekly" ? "Your weekly policy intelligence digest" : "Your daily policy intelligence digest";
    const { html, text } = renderDigest(appUrl, r.org_name, items, heading);
    const subject = items.length === 1 ? `[${items[0].priority.toUpperCase()}] ${items[0].title}`.slice(0, 180) : `${heading} — ${items.length} updates`;
    const sent = await sendEmail({ to: r.email, subject, html, text, kind: r.frequency === "realtime" ? "alert" : "digest", userId: r.user_id, orgId: r.organization_id });
    // Mark as emailed whenever delivery was attempted to the outbox (sent or skipped without provider),
    // so the same alert is never emailed twice. Failed sends are retried on the next run.
    if (sent.status !== "failed") {
      await sql`update public.notifications set emailed_at = now() where id = any(${items.map((i) => i.id)})`;
      notified += items.length;
    }
    emails++;
  }
  return { emails, notifications: notified };
}

export async function runNotificationCycle() {
  const changes = await generateNotifications();
  const deadlines = await deadlineReminders();
  const searches = await savedSearchAlerts();
  const delivery = await deliverEmails();
  return { ...changes, deadlines, searches, ...delivery };
}
