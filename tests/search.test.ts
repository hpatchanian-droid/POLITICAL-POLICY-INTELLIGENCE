import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminDb, closeDb } from "@/lib/db";
import { getFeed } from "@/lib/queries";
import { upsertRecord } from "@/lib/ingestion/pipeline";
import { assertTestDatabase, createOrg, createUser, ensureTestSource } from "./db";

let user: { id: string }, org: string;
const stamp = Date.now();

beforeAll(async () => {
  await assertTestDatabase();
  user = await createUser("searcher");
  org = await createOrg(user.id, "Search Co");
  const source = await ensureTestSource();
  await adminDb().begin((tx) => upsertRecord(tx as never, source, {
    externalId: `search-test/${stamp}`, type: "regulation_proposed",
    title: `Règlement modifiant le Règlement sur la qualité de l'atmosphère ${stamp}`,
    summary: "Projet publié dans la Gazette officielle du Québec.", bodyText: null, language: "fr", jurisdictionCode: "CA-QC",
    status: "draft_published", sourceUrl: "https://www.publicationsduquebec.gouv.qc.ca/fileadmin/gazette/search-test.pdf",
    publishedAt: new Date(), raw: {},
  }));
});
afterAll(() => closeDb());

describe("search", () => {
  it("is accent-insensitive in both directions", async () => {
    for (const q of [`reglement atmosphere ${stamp}`, `Règlement atmosphère ${stamp}`, `QUEBEC atmosphere ${stamp}`]) {
      const r = await getFeed(user.id, org, { q });
      expect(r.items.map((i) => i.title), q).toEqual([expect.stringContaining(String(stamp))]);
    }
  });

  it("matches partial title text without accents", async () => {
    const r = await getFeed(user.id, org, { q: `qualite de l'atmosphere ${stamp}` });
    expect(r.items).toHaveLength(1);
  });
});
