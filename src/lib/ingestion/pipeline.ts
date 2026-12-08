/**
 * Ingestion pipeline: runs a connector, validates/normalizes records, detects
 * new vs changed vs unchanged records via content hashes, writes change history,
 * logs the run, and updates the source's health status.
 */
import { adminDb, type Tx } from "../db";
import { classify } from "../classify";
import { computeSignificance } from "../scoring";
import { writePlaces } from "../geo/store";
import { QC_GAZETTE_SOURCE, linkQcDrafts } from "./links";
import { getConnector } from "./registry";
import type { ConnectorContext, NormalizedRecord } from "./types";
import { sha256, stableStringify } from "./util";

export type UpsertOutcome = { id: string; outcome: "created" | "updated" | "unchanged"; changes: string[] };

export function contentHashOf(r: NormalizedRecord): string {
  const { raw: _raw, backfill: _backfill, ...rest } = r;
  void _raw; void _backfill;
  if (rest.regulatory) {
    // Derived fields are excluded, so adding or refining one never reads as a source change.
    const { gazettePage: _p, draftIssueDate: _d, draftPage: _dp, ...reg } = rest.regulatory;
    void _p; void _d; void _dp;
    return sha256(stableStringify({ ...rest, regulatory: reg }));
  }
  return sha256(stableStringify(rest));
}

/** Writes the derived regulatory fields and the draft ↔ final links (also for unchanged records). */
async function writeDerived(tx: Tx, id: string, sourceId: string, r: NormalizedRecord) {
  const g = r.regulatory;
  if (!g) return;
  await tx`update public.regulatory_items set gazette_page = ${g.gazettePage ?? null},
      draft_issue_date = ${g.draftIssueDate ?? null}, draft_page = ${g.draftPage ?? null}
    where development_id = ${id}`;
  if (sourceId === QC_GAZETTE_SOURCE) await linkQcDrafts(tx, id);
}

function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

async function institutionId(tx: Tx, jurisdiction: string, name: string | null | undefined): Promise<string | null> {
  if (!name) return null;
  const [row] = await tx`
    insert into public.institutions (jurisdiction_code, name)
    values (${jurisdiction}, ${name.slice(0, 300)})
    on conflict (jurisdiction_code, name) do update set name = excluded.name
    returning id`;
  return row.id as string;
}

async function writeChildren(tx: Tx, id: string, r: NormalizedRecord) {
  if (r.legislation) {
    const l = r.legislation;
    await tx`
      insert into public.legislation (development_id, jurisdiction_code, legislature, parliament, session, bill_number, bill_type,
        is_government_bill, originating_chamber, sponsor, stage, status, introduced_at, passed_first_chamber_at,
        passed_second_chamber_at, royal_assent_at, statute_reference, votes)
      values (${id}, ${r.jurisdictionCode}, ${l.legislature}, ${l.parliament ?? null}, ${l.session ?? null}, ${l.billNumber},
        ${l.billType ?? null}, ${l.isGovernmentBill ?? null}, ${l.originatingChamber ?? null}, ${l.sponsor ?? null},
        ${l.stage ?? null}, ${l.status}, ${l.introducedAt ?? null}, ${l.passedFirstChamberAt ?? null},
        ${l.passedSecondChamberAt ?? null}, ${l.royalAssentAt ?? null}, ${l.statuteReference ?? null},
        ${tx.json((l.votes ?? []) as never)})
      on conflict (development_id) do update set
        bill_type = excluded.bill_type, is_government_bill = excluded.is_government_bill,
        originating_chamber = excluded.originating_chamber, sponsor = excluded.sponsor, stage = excluded.stage,
        status = excluded.status, introduced_at = excluded.introduced_at,
        passed_first_chamber_at = excluded.passed_first_chamber_at, passed_second_chamber_at = excluded.passed_second_chamber_at,
        royal_assent_at = excluded.royal_assent_at, statute_reference = excluded.statute_reference, votes = excluded.votes`;
  }
  if (r.regulatory) {
    const g = r.regulatory;
    await tx`
      insert into public.regulatory_items (development_id, publication, issue_date, section, enabling_act,
        registration_number, comment_period_days, comment_deadline, comment_basis, effective_basis)
      values (${id}, ${g.publication}, ${g.issueDate ?? null}, ${g.section ?? null}, ${g.enablingAct ?? null},
        ${g.registrationNumber ?? null}, ${g.commentPeriodDays ?? null}, ${g.commentDeadline ?? null},
        ${g.commentBasis ?? null}, ${g.effectiveBasis ?? null})
      on conflict (development_id) do update set publication = excluded.publication, issue_date = excluded.issue_date,
        section = excluded.section, enabling_act = excluded.enabling_act, registration_number = excluded.registration_number,
        comment_period_days = excluded.comment_period_days, comment_deadline = excluded.comment_deadline,
        comment_basis = excluded.comment_basis, effective_basis = excluded.effective_basis`;
  }
  for (const e of r.events ?? []) {
    await tx`
      insert into public.development_events (development_id, occurred_at, label, chamber, detail, url)
      values (${id}, ${e.occurredAt}, ${e.label.slice(0, 500)}, ${e.chamber ?? null}, ${e.detail ?? null}, ${e.url ?? null})
      on conflict (development_id, occurred_at, label, chamber) do update set detail = excluded.detail, url = excluded.url`;
  }
  for (const ref of r.references ?? []) {
    await tx`
      insert into public.development_references (development_id, label, url, kind)
      values (${id}, ${ref.label.slice(0, 500)}, ${ref.url}, ${ref.kind ?? "document"})
      on conflict (development_id, url) do update set label = excluded.label, kind = excluded.kind`;
  }
}

function snapshot(r: NormalizedRecord) {
  return JSON.parse(JSON.stringify(r));
}

export async function upsertRecord(tx: Tx, sourceId: string, input: NormalizedRecord): Promise<UpsertOutcome> {
  // Titles are single-line display strings regardless of how the source wraps them.
  const r: NormalizedRecord = { ...input, title: input.title?.replace(/\s+/g, " ").trim(), titleAlt: input.titleAlt?.replace(/\s+/g, " ").trim() ?? null };
  if (!r.externalId || !r.title || !r.sourceUrl) throw new Error("record missing externalId/title/sourceUrl");
  if (!/^https:\/\//.test(r.sourceUrl)) throw new Error(`source URL must be https: ${r.sourceUrl}`);

  const hash = contentHashOf(r);
  const cls = classify({ title: r.title, titleAlt: r.titleAlt, summary: r.summary, body: r.bodyText, institution: r.institutionName });
  const sig = computeSignificance({
    type: r.type, status: r.status, isGovernmentBill: r.legislation?.isGovernmentBill,
    title: r.title, summary: r.summary, topicsCount: cls.topics.length, section: r.regulatory?.section ?? null,
  });
  const classification = { matches: cls.matches, industryReasons: cls.industryReasons };

  const [existing] = await tx`
    select d.id, d.content_hash, d.version, d.title, d.status, d.status_label, d.deadline_at, d.effective_at,
           d.summary, d.body_text, l.stage
    from public.developments d left join public.legislation l on l.development_id = d.id
    where d.source_id = ${sourceId} and d.external_id = ${r.externalId}
    for update of d`;

  if (!existing) {
    const instId = await institutionId(tx, r.jurisdictionCode, r.institutionName);
    const [row] = await tx`
      insert into public.developments (source_id, external_id, type, title, title_alt, summary, body_text, language,
        jurisdiction_code, institution_name, institution_id, status, status_label, source_url, published_at,
        source_updated_at, deadline_at, effective_at, content_hash, raw, topics, industries, classification,
        significance, significance_reasons)
      values (${sourceId}, ${r.externalId}, ${r.type}, ${r.title}, ${r.titleAlt ?? null}, ${r.summary ?? null},
        ${r.bodyText ?? null}, ${r.language}, ${r.jurisdictionCode}, ${r.institutionName ?? null}, ${instId},
        ${r.status ?? null}, ${r.statusLabel ?? null}, ${r.sourceUrl}, ${r.publishedAt ?? null},
        ${r.sourceUpdatedAt ?? null}, ${r.deadlineAt ?? null}, ${r.effectiveAt ?? null}, ${hash},
        ${tx.json(r.raw as never)}, ${cls.topics}, ${cls.industries}, ${tx.json(classification as never)},
        ${sig.score}, ${tx.json(sig.reasons as never)})
      returning id`;
    const id = row.id as string;
    await writeChildren(tx, id, r);
    await writePlaces(tx, id, { title: r.title, summary: r.summary, body: r.bodyText, sourceId: sourceId });
    await writeDerived(tx, id, sourceId, r);
    await tx`insert into public.development_versions (development_id, version, content_hash, snapshot)
             values (${id}, 1, ${hash}, ${tx.json(snapshot(r))})`;
    await tx`insert into public.development_changes (development_id, change_type, summary, new_value)
             values (${id}, 'created', ${"First retrieved from source"}, ${r.statusLabel ?? null})`;
    return { id, outcome: "created", changes: ["created"] };
  }

  const id = existing.id as string;
  if (existing.content_hash === hash) {
    // A fresh read of immutable text is kept, so later runs reuse it instead of re-fetching.
    if (r.backfill) await tx`update public.developments set last_retrieved_at = now(), raw = ${tx.json(r.raw as never)} where id = ${id}`;
    else await tx`update public.developments set last_retrieved_at = now() where id = ${id}`;
    await writeDerived(tx, id, sourceId, r);
    return { id, outcome: "unchanged", changes: [] };
  }

  // Change detection on the fields that matter to users.
  const changes: { type: string; field: string; old: string | null; neu: string | null; summary: string }[] = [];
  const cmp = (type: string, field: string, oldV: string | null, newV: string | null, label: string) => {
    if ((oldV ?? null) !== (newV ?? null)) changes.push({ type, field, old: oldV, neu: newV, summary: label });
  };
  cmp("status", "status_label", existing.status_label as string | null, r.statusLabel ?? null,
    `Status changed: ${existing.status_label ?? "—"} → ${r.statusLabel ?? "—"}`);
  if (r.legislation) {
    cmp("stage", "stage", existing.stage as string | null, r.legislation.stage ?? null,
      `Legislative stage: ${existing.stage ?? "—"} → ${r.legislation.stage ?? "—"}`);
  }
  cmp("title", "title", existing.title as string, r.title, "Title changed");
  cmp("deadline", "deadline_at", iso(existing.deadline_at as Date | null), iso(r.deadlineAt), "Deadline changed");
  cmp("effective", "effective_at", iso(existing.effective_at as Date | null), iso(r.effectiveAt), "Effective date changed");
  if ((existing.summary ?? null) !== (r.summary ?? null) || (existing.body_text ?? null) !== (r.bodyText ?? null)) {
    changes.push({ type: "content", field: "content", old: null, neu: null, summary: "Source text updated" });
  }
  if (!changes.length) changes.push({ type: "content", field: "metadata", old: null, neu: null, summary: "Source record updated (events, references or metadata)" });
  // Re-reading immutable published text is not a change at the source: text and the dates
  // derived from it are recorded as 'retrieval' (never alerted on).
  if (r.backfill) {
    // Dates as the user reads them (Eastern time), not UTC instants.
    const day = (v: string | null) => (v ? new Date(v).toLocaleDateString("en-CA", { timeZone: "America/Toronto" }) : "none");
    for (const c of changes) {
      if (c.type === "content" && c.field === "content") {
        c.summary = existing.body_text == null ? "Official text retrieved and stored (the source itself did not change)"
          : "Stored text re-extracted from the official document (the source itself did not change)";
      } else if (c.type === "deadline") c.summary = `Comment deadline read from the official text: ${day(c.neu)}`;
      else if (c.type === "effective") c.summary = `Coming-into-force date read from the official text: ${day(c.neu)}`;
      else continue;
      c.type = "retrieval";
    }
  }
  const backfill = !!r.backfill && changes.every((c) => c.type === "retrieval");

  const newVersion = (existing.version as number) + 1;
  const instId = await institutionId(tx, r.jurisdictionCode, r.institutionName);
  await tx`
    update public.developments set
      type = ${r.type}, title = ${r.title}, title_alt = ${r.titleAlt ?? null}, summary = ${r.summary ?? null},
      body_text = ${r.bodyText ?? null}, language = ${r.language}, institution_name = ${r.institutionName ?? null},
      institution_id = ${instId}, status = ${r.status ?? null}, status_label = ${r.statusLabel ?? null},
      source_url = ${r.sourceUrl}, published_at = ${r.publishedAt ?? null}, source_updated_at = ${r.sourceUpdatedAt ?? null},
      deadline_at = ${r.deadlineAt ?? null}, effective_at = ${r.effectiveAt ?? null}, content_hash = ${hash},
      raw = ${tx.json(r.raw as never)}, topics = ${cls.topics}, industries = ${cls.industries},
      classification = ${tx.json(classification as never)}, significance = ${sig.score},
      significance_reasons = ${tx.json(sig.reasons as never)}, version = ${newVersion},
      last_retrieved_at = now(), last_changed_at = ${backfill ? tx`last_changed_at` : tx`now()`}
    where id = ${id}`;
  await writeChildren(tx, id, r);
  await writePlaces(tx, id, { title: r.title, summary: r.summary, body: r.bodyText, sourceId: sourceId });
  await writeDerived(tx, id, sourceId, r);
  await tx`insert into public.development_versions (development_id, version, content_hash, snapshot)
           values (${id}, ${newVersion}, ${hash}, ${tx.json(snapshot(r))})`;
  for (const c of changes) {
    await tx`insert into public.development_changes (development_id, change_type, field, old_value, new_value, summary)
             values (${id}, ${c.type}, ${c.field}, ${c.old}, ${c.neu}, ${c.summary})`;
  }
  return { id, outcome: "updated", changes: changes.map((c) => c.type) };
}

export interface RunResult {
  runId: string;
  sourceId: string;
  status: "success" | "partial" | "failed";
  fetched: number;
  created: number;
  updated: number;
  unchanged: number;
  errors: { externalId?: string; url?: string; message: string }[];
  changedIds: string[];
  durationMs: number;
}

export async function runSource(
  sourceId: string,
  opts: { trigger?: string; maxDetailFetches?: number; log?: (m: string) => void; /** Re-fetch detail pages instead of reusing stored copies (e.g. after a parser fix). */ refresh?: boolean } = {},
): Promise<RunResult> {
  const sql = adminDb();
  const connector = getConnector(sourceId);
  const log = opts.log ?? (() => {});
  const started = Date.now();
  const [run] = await sql`insert into public.ingestion_runs (source_id, trigger) values (${sourceId}, ${opts.trigger ?? "manual"}) returning id`;
  const runId = run.id as string;

  const known = await sql`select external_id, content_hash from public.developments where source_id = ${sourceId}`;
  const errors: RunResult["errors"] = [];
  const counts = { fetched: 0, created: 0, updated: 0, unchanged: 0 };
  const changedIds: string[] = [];
  let fatal: string | null = null;

  const ctx: ConnectorContext = {
    knownHashes: opts.refresh ? new Map() : new Map(known.map((k) => [k.external_id as string, k.content_hash as string])),
    loadRaw: async (externalId) => {
      const [r] = await sql`select raw from public.developments where source_id = ${sourceId} and external_id = ${externalId}`;
      return r?.raw ?? null;
    },
    log,
    reportError: (e) => {
      errors.push({ ...e, message: e.message.slice(0, 500) });
      log(`  ! ${e.externalId ?? e.url ?? ""} ${e.message}`);
    },
    limits: { maxDetailFetches: opts.maxDetailFetches ?? Number(process.env.INGEST_MAX_DETAIL_FETCHES ?? 400) },
  };

  try {
    if (!connector) throw new Error(`No connector implemented for source '${sourceId}'`);
    for await (const record of connector.fetch(ctx)) {
      counts.fetched++;
      try {
        const res = await sql.begin((tx) => upsertRecord(tx, sourceId, record));
        counts[res.outcome]++;
        if (res.outcome !== "unchanged") changedIds.push(res.id);
      } catch (e) {
        ctx.reportError({ externalId: record.externalId, message: `store failed: ${(e as Error).message}` });
      }
    }
  } catch (e) {
    fatal = (e as Error).message;
    errors.push({ message: `fatal: ${fatal}`.slice(0, 500) });
    log(`  ✗ fatal: ${fatal}`);
  }

  const status: RunResult["status"] = fatal
    ? counts.fetched > 0 ? "partial" : "failed"
    : errors.length > 0 ? (counts.fetched > errors.length ? "partial" : "failed") : "success";
  const durationMs = Date.now() - started;

  await sql`
    update public.ingestion_runs set finished_at = now(), status = ${status}, fetched = ${counts.fetched},
      created = ${counts.created}, updated = ${counts.updated}, unchanged = ${counts.unchanged},
      error_count = ${errors.length}, errors = ${sql.json(errors.slice(0, 50) as never)}, duration_ms = ${durationMs}
    where id = ${runId}`;
  await sql`
    update public.sources set
      last_run_at = now(),
      last_success_at = case when ${status} <> 'failed' then now() else last_success_at end,
      connection_status = case ${status} when 'success' then 'operational' when 'partial' then 'degraded' else 'failing' end,
      consecutive_failures = case when ${status} = 'failed' then consecutive_failures + 1 else 0 end,
      last_error = ${errors[0]?.message ?? null},
      record_count = (select count(*) from public.developments where source_id = ${sourceId})
    where id = ${sourceId}`;

  return { runId, sourceId, status, ...counts, errors, changedIds, durationMs };
}
