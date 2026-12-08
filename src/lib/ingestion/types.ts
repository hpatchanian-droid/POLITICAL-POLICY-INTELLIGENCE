import type { DevelopmentType } from "../taxonomy";
import type { BillStatus } from "../legislation/status";

export interface NormalizedEvent {
  occurredAt: Date;
  label: string;
  chamber?: string | null;
  detail?: string | null;
  url?: string | null;
}

export interface NormalizedReference { label: string; url: string; kind?: string }

export interface NormalizedLegislation {
  legislature: string;
  parliament?: number | null;
  session?: number | null;
  billNumber: string;
  billType?: string | null;
  isGovernmentBill?: boolean | null;
  originatingChamber?: string | null;
  sponsor?: string | null;
  stage?: string | null;
  status: BillStatus;
  introducedAt?: Date | null;
  passedFirstChamberAt?: Date | null;
  passedSecondChamberAt?: Date | null;
  royalAssentAt?: Date | null;
  statuteReference?: string | null;
  votes?: unknown[];
}

export interface NormalizedRegulatory {
  publication: string;
  issueDate?: string | null;
  section?: string | null;
  enablingAct?: string | null;
  registrationNumber?: string | null;
  commentPeriodDays?: number | null;
  commentDeadline?: string | null;
  /** The official wording a computed comment deadline was derived from. */
  commentBasis?: string | null;
  /** The official wording the effective date was read or computed from. */
  effectiveBasis?: string | null;
  /**
   * Derived fields (not part of the content hash: they come from the text and index already
   * hashed). Page on which the instrument begins in its issue, and, for a final instrument,
   * the issue (and page) in which its draft appeared, as its text states.
   */
  gazettePage?: number | null;
  draftIssueDate?: string | null;
  draftPage?: number | null;
}

/** The common shape every connector produces. */
export interface NormalizedRecord {
  externalId: string;
  type: DevelopmentType;
  title: string;
  titleAlt?: string | null;
  summary?: string | null;
  bodyText?: string | null;
  language: "en" | "fr";
  jurisdictionCode: string;
  institutionName?: string | null;
  status?: string | null;
  statusLabel?: string | null;
  sourceUrl: string;
  publishedAt?: Date | null;
  sourceUpdatedAt?: Date | null;
  deadlineAt?: Date | null;
  effectiveAt?: Date | null;
  raw: unknown;
  legislation?: NormalizedLegislation;
  regulatory?: NormalizedRegulatory;
  events?: NormalizedEvent[];
  references?: NormalizedReference[];
  /**
   * Set when the connector read immutable published text in this run (e.g. extracted it
   * from an official PDF). Differences in stored text, and in deadlines or effective dates
   * derived from it, are then recorded as 'retrieval' changes — what we read changed, not
   * the source — and are not alerted on. Title and status changes are still real changes.
   * Not part of the content hash.
   */
  backfill?: boolean;
}

export interface ConnectorContext {
  /** Previously stored content hashes by external id, for incremental fetching. */
  knownHashes: Map<string, string>;
  /** Previously stored raw records by external id (only loaded when a connector asks). */
  loadRaw: (externalId: string) => Promise<unknown | null>;
  log: (msg: string) => void;
  reportError: (err: { externalId?: string; url?: string; message: string }) => void;
  limits: { maxDetailFetches: number };
}

export interface Connector {
  sourceId: string;
  /** Validates and normalizes; yields records one by one so failures are isolated. */
  fetch(ctx: ConnectorContext): AsyncIterable<NormalizedRecord>;
}
