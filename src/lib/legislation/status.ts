/**
 * Normalized legislative statuses. The source wording is always stored and shown
 * alongside (legislation.stage / developments.status_label). Rules:
 *  - Royal assent ≠ in force. `in_force` is only assigned when a source states it.
 *  - Passing one chamber ≠ enacted.
 */
export const BILL_STATUSES = {
  pro_forma: { label: "Pro forma", tone: "muted", order: 0, description: "Introduced as a formality at the opening of a session; not intended to proceed." },
  introduced: { label: "Introduced", tone: "info", order: 1, description: "Tabled and given first reading; debate on the principle has not concluded." },
  in_committee: { label: "In committee", tone: "info", order: 2, description: "Under study by a parliamentary committee (consultations or clause-by-clause)." },
  under_consideration: { label: "Under consideration", tone: "info", order: 3, description: "At report stage, third reading, or consideration of amendments in a chamber." },
  passed_one_chamber: { label: "Passed one chamber", tone: "warn", order: 4, description: "Adopted by the originating chamber; under consideration in the other chamber." },
  passed: { label: "Passed — awaiting assent", tone: "warn", order: 5, description: "Adopted by the legislature; not yet law until royal assent." },
  royal_assent: { label: "Royal assent", tone: "good", order: 6, description: "Enacted. Provisions may come into force on assent, on a fixed date, or by order — check coming-into-force provisions." },
  in_force: { label: "In force", tone: "good", order: 7, description: "The source states the provisions are in force." },
  outside_order_of_precedence: { label: "Not scheduled for debate", tone: "muted", order: 1, description: "Private member's bill outside the Order of Precedence; it cannot advance unless drawn for debate." },
  defeated: { label: "Defeated", tone: "bad", order: 8, description: "Defeated in a vote." },
  not_proceeded: { label: "Not proceeded with", tone: "bad", order: 8, description: "Withdrawn or not proceeded with." },
  died_on_order_paper: { label: "Died on the Order Paper", tone: "bad", order: 8, description: "The session ended before the bill completed the legislative process." },
} as const;

export type BillStatus = keyof typeof BILL_STATUSES;
export const ACTIVE_BILL_STATUSES: BillStatus[] = ["introduced", "in_committee", "under_consideration", "passed_one_chamber", "passed"];

type FederalInput = {
  statusName: string;
  isHouseBill: boolean;
  isSessionOngoing?: boolean;
  receivedRoyalAssent?: boolean;
};

/** Maps LEGISinfo StatusNameEn to a normalized status. Unknown wording → under_consideration (never "passed"). */
export function normalizeFederalStatus(i: FederalInput): BillStatus {
  const s = i.statusName.toLowerCase();
  if (i.receivedRoyalAssent || s.includes("royal assent received")) return "royal_assent";
  if (s.includes("awaiting royal assent")) return "passed";
  if (s.includes("defeated")) return "defeated";
  if (s.includes("not proceeded")) return "not_proceeded";
  if (s.includes("pro forma")) return "pro_forma";
  if (i.isSessionOngoing === false) return "died_on_order_paper";
  if (s.includes("outside the order of precedence")) return "outside_order_of_precedence";
  if (s.includes("amendments made by")) return "under_consideration";
  const origin = i.isHouseBill ? "house of commons" : "senate";
  const other = i.isHouseBill ? "senate" : "house of commons";
  if (s.includes("awaiting first reading in the " + other) || s.includes("awaiting first reading in " + other)) return "passed_one_chamber";
  const inOther = s.includes(`in the ${other}`);
  if (inOther) return "passed_one_chamber";
  if (s.includes(`in the ${origin}`) || s.includes("at ")) {
    if (s.includes("second reading")) return "introduced";
    if (s.includes("committee")) return "in_committee";
    if (s.includes("report stage") || s.includes("third reading")) return "under_consideration";
  }
  if (s.includes("first reading")) return "introduced";
  return "under_consideration";
}

/** Maps the Assemblée nationale "Dernière étape franchie" (last completed stage) to a status. */
export function normalizeQuebecStage(stage: string): BillStatus {
  const s = stage.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (s.includes("sanction")) return "royal_assent";
  if (/^adoption$/.test(s.trim()) || s.trim() === "adoption du projet de loi") return "passed";
  if (s.includes("prise en consideration")) return "under_consideration";
  if (s.includes("etude detaillee")) return "under_consideration";
  if (s.includes("adoption du principe")) return "in_committee";
  if (s.includes("consultation")) return "introduced";
  if (s.includes("presentation")) return "introduced";
  if (s.includes("retir")) return "not_proceeded";
  if (s.includes("rejet") || s.includes("defait")) return "defeated";
  return "under_consideration";
}
