import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { adminDb, closeDb, withUser } from "@/lib/db";
import { contentHashOf, upsertRecord } from "@/lib/ingestion/pipeline";
import { matchQcDraft } from "@/lib/ingestion/links";
import { fmtDate } from "@/lib/format";
import type { NormalizedRecord } from "@/lib/ingestion/types";
import { recomputeRelevance } from "@/lib/relevance";
import { deliverEmails, generateNotifications, kindFor } from "@/lib/notify";
import { assertTestDatabase, createOrg, createUser, ensureTestSource } from "./db";

let source: string;
const PUBLISHED = new Date(Date.now() - 2 * 86400_000);
const ext = `C-${Math.floor(Math.random() * 1e6)}`;
const bill = (o: Partial<NormalizedRecord> = {}): NormalizedRecord => ({
  externalId: `test/${ext}`, type: "bill", title: `Bill ${ext}: Housing Construction Acceleration Act`,
  summary: "An Act to accelerate housing construction and modernize the building code.", language: "en",
  jurisdictionCode: "CA", status: "introduced", statusLabel: "At second reading in the House of Commons",
  sourceUrl: `https://www.parl.ca/legisinfo/en/bill/test/${ext}`, publishedAt: PUBLISHED, sourceUpdatedAt: PUBLISHED, raw: { n: 1 },
  legislation: { legislature: "Parliament of Canada", parliament: 99, session: 1, billNumber: ext, status: "introduced", isGovernmentBill: true },
  events: [{ occurredAt: new Date("2026-11-01T15:00:00Z"), label: "First reading", chamber: "House of Commons" }],
  ...o,
});
const upsert = (r: NormalizedRecord) => adminDb().begin((tx) => upsertRecord(tx as never, source, r));

beforeAll(async () => {
  await assertTestDatabase();
  source = await ensureTestSource();
});
afterAll(() => closeDb());

describe("change detection", () => {
  let id: string;
  it("creates, then recognizes an identical record as unchanged", async () => {
    const a = await upsert(bill());
    expect(a.outcome).toBe("created");
    id = a.id;
    const b = await upsert(bill({ raw: { n: 2, fetchedAt: Date.now() } })); // raw payload differences don't count
    expect(b.outcome).toBe("unchanged");
  });

  it("records a status change with a new version and a change entry", async () => {
    const r = await upsert(bill({ status: "passed_one_chamber", statusLabel: "At second reading in the Senate",
      legislation: { legislature: "Parliament of Canada", parliament: 99, session: 1, billNumber: ext, status: "passed_one_chamber", isGovernmentBill: true } }));
    expect(r.outcome).toBe("updated");
    const [d] = await adminDb()`select version, status from public.developments where id = ${id}`;
    expect(d.version).toBe(2);
    expect(d.status).toBe("passed_one_chamber");
    const changes = await adminDb()`select change_type, summary from public.development_changes where development_id = ${id} order by detected_at`;
    expect(changes.map((c) => c.change_type)).toEqual(expect.arrayContaining(["created", "status"]));
    const versions = await adminDb()`select count(*)::int as n from public.development_versions where development_id = ${id}`;
    expect(versions[0].n).toBeGreaterThanOrEqual(2);
  });

  it("normalizes multi-line titles", async () => {
    const r = await upsert(bill({ externalId: `test/${ext}-ml`, title: "Regulations Amending the\n   Building Code", sourceUrl: `https://www.parl.ca/x/${ext}-ml`, type: "regulation_final", legislation: undefined }));
    const [d] = await adminDb()`select title from public.developments where id = ${r.id}`;
    expect(d.title).toBe("Regulations Amending the Building Code");
  });

  it("text stored for the first time is a 'retrieval', not a change at the source", async () => {
    const base = { externalId: `test/${ext}-gaz`, type: "regulation_proposed" as const, title: "Projet de règlement — Code de sécurité pour les travaux de construction",
      summary: null, bodyText: null, language: "fr" as const, jurisdictionCode: "CA-QC", sourceUrl: `https://www.publicationsduquebec.gouv.qc.ca/x/${ext}.pdf`,
      publishedAt: PUBLISHED, raw: {}, legislation: undefined, events: [] };
    const a = await upsert(bill(base));
    const [before] = await adminDb()`select last_changed_at from public.developments where id = ${a.id}`;
    const deadline = new Date("2027-01-09T23:59:00Z");
    const r = await upsert(bill({ ...base, bodyText: "Avis est donné … délai de 45 jours à compter de la présente publication.", deadlineAt: deadline, backfill: true }));
    expect(r.outcome).toBe("updated");
    const changes = await adminDb()`select change_type, summary from public.development_changes where development_id = ${a.id} and change_type <> 'created'`;
    expect(changes.map((c) => c.change_type)).toEqual(["retrieval", "retrieval"]);
    expect(changes.map((c) => c.summary).join(" | ")).toMatch(/Comment deadline read from the official text: 2027-01-09.*the source itself did not change|the source itself did not change.*Comment deadline read/);
    const [after] = await adminDb()`select last_changed_at, deadline_at from public.developments where id = ${a.id}`;
    expect(after.last_changed_at).toEqual(before.last_changed_at);
    expect(after.deadline_at).toEqual(deadline);
    expect(kindFor("retrieval", "regulation_proposed")).toBeNull(); // never alerted on
    // The flag is not part of the content hash: the next run is unchanged.
    const again = await upsert(bill({ ...base, bodyText: "Avis est donné … délai de 45 jours à compter de la présente publication.", deadlineAt: deadline }));
    expect(again.outcome).toBe("unchanged");
    // An identical fresh read still stores its raw payload (so it is reused next time).
    const reread = await upsert(bill({ ...base, bodyText: "Avis est donné … délai de 45 jours à compter de la présente publication.", deadlineAt: deadline, backfill: true, raw: { text: { status: "ok" } } }));
    expect(reread.outcome).toBe("unchanged");
    const [stored] = await adminDb()`select raw from public.developments where id = ${a.id}`;
    expect(stored.raw).toEqual({ text: { status: "ok" } });
    // A title change from the index is still a real change, even on a run that re-read the text.
    await upsert(bill({ ...base, title: `${base.title} — Modification`, bodyText: "Avis est donné … texte ré-extrait.", deadlineAt: deadline, backfill: true }));
    const latest = await adminDb()`select change_type, summary from public.development_changes where development_id = ${a.id} order by detected_at desc, change_type limit 2`;
    expect(latest.map((c) => c.change_type).sort()).toEqual(["retrieval", "title"]);
    expect(latest.find((c) => c.change_type === "retrieval")?.summary).toMatch(/re-extracted/);
    const [moved] = await adminDb()`select last_changed_at from public.developments where id = ${a.id}`;
    expect(moved.last_changed_at > before.last_changed_at).toBe(true);
  });

  it("stores the places named in the text, and replaces them when the text changes", async () => {
    const news = (body: string) => bill({
      externalId: `test/${ext}-places`, type: "announcement", legislation: undefined, events: [],
      title: "Funding for wastewater infrastructure", bodyText: body,
    });
    const a = await upsert(news("News release December 4, 2026 – Abbotsford, British Columbia – Today, the Township of Nipigon…"));
    const places = async () => (await adminDb()`select place_name, mention from public.development_places where development_id = ${a.id} order by place_name`)
      .map((r) => `${r.place_name}/${r.mention}`);
    expect(await places()).toEqual(["Abbotsford/dateline", "Nipigon/named"]);
    await upsert(news("News release December 4, 2026 – Ottawa, Ontario – Today, the Ville de Laval…"));
    expect(await places()).toEqual(["Laval/named"]);
    // Readable by any signed-in user, like the development itself.
    const user = await createUser("places");
    const seen = await withUser(user.id, (tx) => tx`select 1 from public.development_places where development_id = ${a.id}`);
    expect(seen).toHaveLength(1);
  });

  it("rejects non-https source URLs", async () => {
    await expect(upsert(bill({ externalId: `test/${ext}-bad`, sourceUrl: "http://insecure.example/x" }))).rejects.toThrow(/https/);
  });
});

describe("alerts", () => {
  it("maps change types to alert kinds", () => {
    expect(kindFor("created", "bill")).toBe("new_bill");
    expect(kindFor("status", "bill")).toBe("bill_status");
    expect(kindFor("created", "regulation_proposed")).toBe("new_regulation");
    expect(kindFor("content", "bill")).toBe("tracked_change");
  });

  it("notifies relevant members once, never duplicates, and emails each alert once", async () => {
    // Org created before the change is detected.
    const u = await createUser("alerts");
    const org = await createOrg(u.id, "Alerts Construction");
    await adminDb()`update public.intelligence_profiles set industries = '{construction}', topics = '{housing}', jurisdictions = '{CA}' where organization_id = ${org}`;
    await adminDb()`update public.notification_preferences set min_priority = 'medium', frequency = 'realtime' where organization_id = ${org}`;
    await adminDb()`update public.development_changes set notified = true where not notified`; // ignore earlier test changes

    const e2 = `C-${Math.floor(Math.random() * 1e6)}`;
    const r = await upsert(bill({ externalId: `test/${e2}`, sourceUrl: `https://www.parl.ca/legisinfo/en/bill/test/${e2}`, title: `Bill ${e2}: Housing Construction Acceleration Act`,
      legislation: { legislature: "Parliament of Canada", parliament: 99, session: 1, billNumber: e2, status: "introduced", isGovernmentBill: true } }));
    await recomputeRelevance({ developmentIds: [r.id], orgIds: [org] });

    const first = await generateNotifications();
    expect(first.created).toBeGreaterThanOrEqual(1);
    const second = await generateNotifications();
    expect(second.created).toBe(0);
    // Re-processing the same change (e.g. after a crash) still cannot duplicate.
    await adminDb()`update public.development_changes set notified = false where development_id = ${r.id}`;
    await generateNotifications();
    const rows = await adminDb()`select kind, priority from public.notifications where user_id = ${u.id} and development_id = ${r.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("new_bill");

    const d1 = await deliverEmails();
    expect(d1.notifications).toBeGreaterThanOrEqual(1);
    const outbox = await adminDb()`select status from public.email_outbox where user_id = ${u.id}`;
    expect(outbox).toHaveLength(1);
    expect(outbox[0].status).toBe("skipped"); // no email provider configured in tests: recorded, never faked as sent
    await deliverEmails();
    expect(await adminDb()`select 1 from public.email_outbox where user_id = ${u.id}`).toHaveLength(1);
  });

  it("does not alert organizations about changes detected before they existed", async () => {
    const e3 = `C-${Math.floor(Math.random() * 1e6)}`;
    const r = await upsert(bill({ externalId: `test/${e3}`, sourceUrl: `https://www.parl.ca/legisinfo/en/bill/test/${e3}`,
      legislation: { legislature: "Parliament of Canada", parliament: 99, session: 1, billNumber: e3, status: "introduced", isGovernmentBill: true } }));
    await new Promise((res) => setTimeout(res, 20));
    const u = await createUser("late");
    const org = await createOrg(u.id, "Latecomer Inc");
    await adminDb()`update public.intelligence_profiles set industries = '{construction}', topics = '{housing}', jurisdictions = '{CA}' where organization_id = ${org}`;
    await recomputeRelevance({ developmentIds: [r.id], orgIds: [org] });
    await generateNotifications();
    expect(await adminDb()`select 1 from public.notifications where user_id = ${u.id} and development_id = ${r.id}`).toHaveLength(0);
  });

  it("users only ever read their own notifications through the app connection", async () => {
    const u = await createUser("reader");
    const rows = await withUser(u.id, (tx) => tx`select 1 from public.notifications`);
    expect(rows).toHaveLength(0);
    expect(randomUUID()).toBeTruthy();
  });
});

describe("Gazette officielle du Québec: draft ↔ final links", () => {
  const n = Math.floor(Math.random() * 1e6);
  const qc = (o: Partial<NormalizedRecord> & { externalId: string }): NormalizedRecord => ({
    type: "regulation_proposed", title: "Table des revenus bruts annuels", summary: null, language: "fr",
    jurisdictionCode: "CA-QC", status: "published", statusLabel: "Projets de règlement",
    sourceUrl: `https://www.publicationsduquebec.gouv.qc.ca/test/${o.externalId}.pdf`, raw: {},
    ...o,
  });
  const upsertQc = (r: NormalizedRecord) => adminDb().begin((tx) => upsertRecord(tx as never, "qc-gazette-officielle", r));
  const relations = async (id: string) => (await adminDb()`select relation, related_id from public.development_relations where development_id = ${id}`)
    .map((r) => `${r.relation}:${r.related_id}`);

  it("matches by page, or by identical title when no page is cited, and never guesses", () => {
    const drafts = [{ id: "a", title: "Table A", page: 3812 }, { id: "b", title: "Table B", page: 3882 }, { id: "c", title: "Table B", page: 3900 }];
    expect(matchQcDraft({ title: "x", draftPage: 3882 }, drafts)).toBe("b");
    expect(matchQcDraft({ title: "TABLE a", draftPage: null }, drafts)).toBe("a");
    expect(matchQcDraft({ title: "Table B", draftPage: null }, drafts)).toBeNull(); // two candidates
    expect(matchQcDraft({ title: "x", draftPage: 1 }, drafts)).toBeNull();
  });

  it("links a final to the draft it cites, whichever arrives first", async () => {
    // Final first: no draft stored yet, the citation is kept.
    const final = await upsertQc(qc({
      externalId: `final-${n}`, type: "regulation_final", statusLabel: "Règlements",
      regulatory: { publication: "Gazette officielle du Québec", issueDate: "2026-12-02", gazettePage: 6266, draftIssueDate: "2026-06-30", draftPage: 38 + n },
    }));
    expect(await relations(final.id)).toEqual([]);
    const other = await upsertQc(qc({ externalId: `other-${n}`, regulatory: { publication: "Gazette officielle du Québec", issueDate: "2026-06-30", gazettePage: 39 + n } }));
    const draft = await upsertQc(qc({ externalId: `draft-${n}`, regulatory: { publication: "Gazette officielle du Québec", issueDate: "2026-06-30", gazettePage: 38 + n } }));
    expect(await relations(final.id)).toEqual([`earlier_draft:${draft.id}`]);
    expect(await relations(draft.id)).toEqual([`later_version:${final.id}`]);
    expect(await relations(other.id)).toEqual([]);
    // Re-reading the final (unchanged) keeps one link.
    const again = await upsertQc(qc({
      externalId: `final-${n}`, type: "regulation_final", statusLabel: "Règlements",
      regulatory: { publication: "Gazette officielle du Québec", issueDate: "2026-12-02", gazettePage: 6266, draftIssueDate: "2026-06-30", draftPage: 38 + n },
    }));
    expect(again.outcome).toBe("unchanged");
    expect(await relations(final.id)).toHaveLength(1);
  });

  it("derived fields are not part of the content hash", () => {
    const base = qc({ externalId: "h", regulatory: { publication: "Gazette officielle du Québec", issueDate: "2026-06-30" } });
    const derived = { ...base, regulatory: { ...base.regulatory!, gazettePage: 1, draftIssueDate: "2026-01-01", draftPage: 2 } };
    expect(contentHashOf(derived)).toBe(contentHashOf(base));
  });
});

describe("calendar dates", () => {
  it("date columns come back as calendar days and display as that day (not the previous one in Eastern time)", async () => {
    const [r] = await adminDb()`select '2026-12-02'::date as d, ${new Date("2026-06-30T00:00:00Z")}::date as from_date`;
    expect(r.d).toBe("2026-12-02");
    expect(r.from_date).toBe("2026-06-30");
    expect(fmtDate(r.d as string)).toBe("Dec 2, 2026");
    // Instants are still shown in Eastern time.
    expect(fmtDate(new Date("2026-12-02T03:00:00Z"))).toBe("Dec 1, 2026");
  });
});

