import { describe, expect, it } from "vitest";
import { extractPdfText } from "@/lib/ingestion/pdf";
import {
  QC_GAZETTE_MAX_BODY, analyzeQcGazetteText, cleanQcGazetteText, extractQcComingIntoForce,
  extractQcCommentPeriod, extractQcEnablingActs, extractQcNoticePurpose, extractQcDraftReference } from "@/lib/ingestion/connectors/qc-gazette";
import { fixtureBytes } from "./helpers";

// Real instrument PDFs from the Gazette officielle du Québec, Partie 2, saved on 2026-12-08:
//   89132 — draft regulation (no 47, 2026-11-25), 89124 — regulation (no 48, 2026-12-02),
//   89148 — ministerial order (no 48, 2026-12-02).
// pdf-no-copy.pdf is a generated test file whose permissions forbid text extraction.
async function textOf(name: string) {
  const r = await extractPdfText(new Uint8Array(fixtureBytes(name)));
  if (r.status !== "ok") throw new Error(`unexpected ${r.status}`);
  return { raw: r.text, pages: r.pages, clean: cleanQcGazetteText(r.text) };
}

describe("PDF text extraction", () => {
  it("extracts text from an official PDF that permits copying", async () => {
    const r = await extractPdfText(new Uint8Array(fixtureBytes("qc-gazette-89132-projet.pdf")));
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.text).toContain("Agents de sécurité");
  });

  it("extracts nothing when the PDF does not permit copying", async () => {
    const r = await extractPdfText(new Uint8Array(fixtureBytes("pdf-no-copy.pdf")));
    expect(r).toEqual({ status: "copy_not_permitted", pages: 1 });
  });
});

describe("Gazette officielle du Québec — instrument text", () => {
  it("removes running headers, the document number and separators; rejoins hyphenation", async () => {
    const { raw, clean } = await textOf("qc-gazette-89132-projet.pdf");
    expect(raw).toContain("GAZETTE OFFICIELLE DU QUÉBEC, 25 novembre 2026");
    expect(clean).not.toContain("GAZETTE OFFICIELLE DU QUÉBEC, 25 novembre 2026");
    expect(clean).not.toContain("♦");
    expect(clean).not.toMatch(/\n89132$/);
    expect(clean.startsWith("Projet de règlement")).toBe(true); // section heading cut from the page is dropped
    expect(clean).toContain("conformément à l’article 5"); // "l’arti-\ncle 5"
    expect(clean).toContain("courrier électronique"); // "électro-\nnique"
    expect(clean).toContain("ci-dessus"); // a real hyphen is kept
    // Enumerated provisions keep their own lines.
    expect(clean).toMatch(/\n1\. L’article 6\.05 du Décret/);
    expect(clean).toMatch(/\n4\. Le présent règlement entre en vigueur/);
  });

  it("draft regulation: comment period, enabling act and purpose come from the notice", async () => {
    const { clean, pages } = await textOf("qc-gazette-89132-projet.pdf");
    const a = analyzeQcGazetteText(clean, pages, "regulation_proposed", "2026-11-25");
    expect(a.comment).toEqual({ days: 45, deadline: "2027-01-09", basis: "délai de 45 jours à compter de la présente publication" });
    expect(a.enablingActs).toBe("Loi sur les décrets de convention collective (chapitre D-2)");
    expect(a.purpose).toMatch(/^Ce projet de règlement propose principalement des modifications de concordance/);
    expect(a.purpose).toContain("n’auraient pas d’impact financier sur les entreprises assujetties, notamment sur les PME.");
    // Every sentence of the purpose is verbatim in the text.
    for (const part of a.purpose!.split("\n\n")) expect(clean.replace(/\s+/g, " ")).toContain(part);
    // A draft's coming-into-force clause is proposed, not in force: not recorded.
    expect(a.comingIntoForce).toBeNull();
  });

  it("regulation: coming into force on the 15th day after publication, computed and labeled", async () => {
    const { clean, pages } = await textOf("qc-gazette-89124-reglement.pdf");
    const a = analyzeQcGazetteText(clean, pages, "regulation_final", "2026-12-02");
    expect(a.comingIntoForce).toEqual({
      date: "2026-12-17",
      computed: true,
      basis: "Le présent règlement entre en vigueur le quinzième jour qui suit la date de sa publication à la Gazette officielle du Québec.",
    });
    expect(a.comment).toBeNull(); // the 45-day delay mentioned there belongs to the earlier draft
    expect(a.enablingActs).toBe("Loi sur les accidents du travail et les maladies professionnelles (chapitre A-3.001)");
    expect(a.purpose).toBeNull();
  });

  it("ministerial order: text kept, nothing invented", async () => {
    const { clean, pages } = await textOf("qc-gazette-89148-arrete.pdf");
    const a = analyzeQcGazetteText(clean, pages, "order", "2026-12-02");
    expect(clean).toContain("municipalité de Maria");
    expect(a.comingIntoForce).toBeNull();
    expect(a.comment).toBeNull();
    expect(a.enablingActs).toBeNull(); // the act is cited in the recitals, not the heading
  });

  it("caps stored text but derives facts from the full text", () => {
    const filler = "Tranche de revenu brut. ".repeat(3000);
    const text = `Règlement\n${filler}\n5. Le présent règlement entre en vigueur le 1er janvier 2027.`;
    const a = analyzeQcGazetteText(text, 69, "regulation_final", "2026-12-02");
    expect(a.truncated).toBe(true);
    expect(a.text!.length).toBe(QC_GAZETTE_MAX_BODY);
    expect(a.comingIntoForce).toEqual({ date: "2027-01-01", computed: false, basis: "Le présent règlement entre en vigueur le 1er janvier 2027." });
  });

  it("comment period: written-out numbers; no comment invitation means no deadline", () => {
    const withComments = "pourra être édicté à l’expiration d’un délai de quarante-cinq jours à compter de la présente publication. Toute personne intéressée ayant des commentaires à formuler est priée de les transmettre avant l’expiration du délai de 45 jours.";
    expect(extractQcCommentPeriod(withComments, "2026-12-02")?.deadline).toBe("2027-01-16");
    expect(extractQcCommentPeriod("pourra être édicté à l’expiration d’un délai de 45 jours à compter de la présente publication.", "2026-12-02")).toBeNull();
    // History of an earlier draft is not a current comment period.
    expect(extractQcCommentPeriod("avec avis qu’à l’expiration d’un délai de quarante-cinq jours à compter de la publication dudit avis, il pourrait être adopté. commentaires", "2026-12-02")).toBeNull();
  });

  it("coming into force: exceptions and several clauses are left unset", () => {
    expect(extractQcComingIntoForce("12. Le présent règlement entre en vigueur le 1er avril 2027, à l’exception de l’article 3 qui entre en vigueur le 1er avril 2028.", "2026-12-02")).toBeNull();
    expect(extractQcComingIntoForce("Le présent règlement entre en vigueur le 1er avril 2027. Le présent règlement entre en vigueur le 1er mai 2027.", "2026-12-02")).toBeNull();
    expect(extractQcComingIntoForce("4. Le présent règlement entre en vigueur à compter du jour de sa publication à la Gazette officielle du Québec.", "2026-11-25"))
      .toMatchObject({ date: "2026-11-25", computed: true });
    expect(extractQcComingIntoForce("Le présent règlement entre en vigueur à la date fixée par le gouvernement.", "2026-11-25")).toBeNull();
    expect(extractQcComingIntoForce("2. Le présent règlement entre en vigueur à la date de sa publication à la Gazette officielle du Québec.", "2026-11-04"))
      .toMatchObject({ date: "2026-11-04", computed: true });
    expect(extractQcComingIntoForce("Le présent arrêté entre en vigueur le 7 décembre 2026 et cesse d’avoir effet après 60 jours.", "2026-12-02"))
      .toEqual({ date: "2026-12-07", computed: false, basis: "Le présent arrêté entre en vigueur le 7 décembre 2026 et cesse d'avoir effet après 60 jours." });
  });

  it("enabling acts are read from the heading only", () => {
    expect(extractQcEnablingActs("Projet de règlement Loi sur la qualité de l’environnement (chapitre Q-2) Avis est donné … Loi sur les règlements (chapitre R-18.1)"))
      .toBe("Loi sur la qualité de l'environnement (chapitre Q-2)");
    expect(extractQcNoticePurpose("Avis est donné. Des renseignements peuvent être obtenus.")).toBeNull();
  });
});

describe("draft citations in final instruments", () => {
  it("reads the issue and page a final regulation cites", () => {
    const t = "Conformément aux articles 10 et 11 de la Loi sur les règlements (chapitre R-18.1), le projet de règlement a été publié à la page 3812 de la Gazette officielle du Québec du 30 juin 2026 avec avis qu’à l’expiration";
    expect(extractQcDraftReference(t)).toMatchObject({ issueDate: "2026-06-30", page: 3812 });
  });

  it("reads an issue-only citation across line breaks, and pages with a thin space", () => {
    const t = "Un projet de ce règlement a été publié conformément aux articles 10 et 11 de la Loi sur les règlements (RLRQ, c. R-18.1), à la Partie 2 de la Gazette\nofficielle du Québec du 12 août 2026, avec avis";
    expect(extractQcDraftReference(t)).toMatchObject({ issueDate: "2026-08-12", page: null });
    expect(extractQcDraftReference("le projet de règlement a été publié à la page 6\u202f197 de la Gazette officielle du Québec du 2 décembre 2026"))
      .toMatchObject({ issueDate: "2026-12-02", page: 6197 });
  });

  it("finds nothing in a text that cites no draft", () => {
    expect(extractQcDraftReference("Le présent règlement entre en vigueur le quinzième jour qui suit la date de sa publication.")).toBeNull();
  });
});

