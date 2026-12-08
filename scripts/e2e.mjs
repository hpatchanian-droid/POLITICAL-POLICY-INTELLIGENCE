/**
 * End-to-end smoke test against a running server (default http://127.0.0.1:3000).
 * Usage: BASE_URL=http://127.0.0.1:3100 node scripts/e2e.mjs [screenshotDir]
 *
 * Exercises: landing → register → onboarding → dashboard → feed filters → detail
 * (save, track) → legislation → search + saved search → watchlist keyword → map →
 * settings (profile save, notification prefs, invite) → report + PDF → sources →
 * alerts → sign out → sign in → tenant isolation (second user cannot read the first's report)
 * → that user accepts an invitation and switches between both organizations.
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const SHOTS = process.argv[2];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const results = [];
async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t });
    console.log(`  ✓ ${name} (${Date.now() - t}ms)`);
  } catch (e) {
    results.push({ name, ok: false, error: e.message });
    console.log(`  ✗ ${name}\n    ${e.message.split("\n")[0]}`);
    throw e;
  }
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false }); };

async function expectText(page, text, timeout = 15000) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout });
}

async function register(page, { name, email, password, company }) {
  await page.goto(`${BASE}/register`);
  await page.fill("#fullName", name);
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("button[type=submit]");
  await page.waitForURL("**/onboarding", { timeout: 20000 });
  await page.fill("#companyName", company);
  await page.selectOption("#industry", "construction");
  await page.selectOption("#companyType", { index: 1 });
  // jurisdictions: both checked by default in onboarding
  for (const t of ["housing", "infrastructure", "public_procurement"]) {
    const box = page.locator(`input[name=topics][value=${t}]`);
    if (await box.count()) await box.check();
  }
  const kw = page.locator("#keywords");
  if (await kw.count()) await kw.fill("housing, infrastructure");
  await page.click("button[type=submit]");
  await page.waitForURL(`${BASE}/app`, { timeout: 60000 });
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });

const stamp = Date.now();
const userA = { name: "E2E Owner", email: `owner+${stamp}@e2e.test`, password: "correct-horse-battery-1", company: `E2E Construction ${stamp}` };
let developmentUrl = "";
let reportUrl = "";
let inviteUrl = "";

try {
  console.log(`E2E against ${BASE}`);
  await step("landing page renders honest coverage", async () => {
    await page.goto(BASE);
    await expectText(page, "Coverage — stated plainly");
    // Coverage comes from the sources table: connected sources have no "planned" note.
    const items = await page.locator("#coverage li").allInnerTexts();
    const line = (name) => items.find((t) => t.includes(name)) ?? "";
    if (!line("Gazette officielle du Québec") || /planned/.test(line("Gazette officielle du Québec"))) throw new Error("Quebec Gazette not shown as connected");
    if (!/planned/.test(line("Montréal"))) throw new Error("municipal source not marked planned");
    await shot(page, "01-landing");
  });

  await step("protected route redirects to login", async () => {
    await page.goto(`${BASE}/app/intelligence`);
    await page.waitForURL("**/login?next=*");
  });

  await step("register + onboarding creates workspace", async () => {
    await register(page, userA);
    await expectText(page, "intelligence brief");
    await shot(page, "02-dashboard");
  });

  await step("dashboard shows ranked, real items", async () => {
    const rows = page.locator("a[href^='/app/developments/']");
    if ((await rows.count()) < 3) throw new Error("expected ranked developments on dashboard");
  });

  await step("feed filters (Quebec bills, recent)", async () => {
    await page.goto(`${BASE}/app/intelligence?jurisdiction=CA-QC&type=bill&sort=recent`);
    await expectText(page, "Intelligence feed");
    const first = page.locator("a[href^='/app/developments/']").first();
    await first.waitFor();
    const badges = await page.locator("main").innerText();
    if (!badges.includes("QC")) throw new Error("Quebec filter not applied");
    await shot(page, "03-feed-qc");
  });

  await step("development detail separates facts / AI / implications", async () => {
    await page.goto(`${BASE}/app/legislation?jurisdiction=CA&sort=relevance`);
    const link = page.locator("tbody a[href^='/app/developments/']").first();
    await link.waitFor();
    await link.click();
    await page.waitForURL("**/app/developments/*");
    developmentUrl = page.url();
    await expectText(page, "Verified facts");
    await expectText(page, "AI analysis");
    await expectText(page, "Relevance to you");
    await expectText(page, "Official source");
    await shot(page, "04-detail");
  });

  await step("save and track an item", async () => {
    await page.getByRole("button", { name: "Save" }).first().click();
    await page.getByRole("button", { name: /Track changes/ }).click();
    await expectText(page, "Tracking");
    await page.goto(`${BASE}/app/saved`);
    await expectText(page, "Organization watchlist");
    const tracked = page.locator("main a[href^='/app/developments/']");
    if ((await tracked.count()) < 2) throw new Error("tracked + saved item should both appear");
  });

  await step("watchlist keyword", async () => {
    await page.fill("input[name=value][placeholder*=keyword]", "prompt payment");
    await page.getByRole("button", { name: "Add keyword" }).click();
    await expectText(page, "Added to watchlist");
    await page.reload();
    await expectText(page, "prompt payment");
    await shot(page, "05-saved");
  });

  await step("search (French term) + save search", async () => {
    await page.goto(`${BASE}/app/search?q=logement`);
    await expectText(page, "result");
    await page.getByRole("button", { name: "Save search" }).click();
    await expectText(page, "Search saved");
    await shot(page, "06-search");
  });

  await step("Quebec Gazette draft regulation: text, purpose and comment period from the notice", async () => {
    await page.goto(`${BASE}/app/regulatory?jurisdiction=CA-QC&type=regulation_proposed&q=${encodeURIComponent("agents de securite")}`);
    await page.locator('a[href^="/app/developments/"]').first().click();
    await page.waitForURL("**/app/developments/*");
    await expectText(page, "Purpose and impact, as stated in the notice");
    await expectText(page, "Ce projet de règlement propose principalement");
    await expectText(page, "Notice wording: « délai de 45 jours à compter de la présente publication »");
    await expectText(page, "Loi sur les décrets de convention collective (chapitre D-2)");
    await expectText(page, "Source text as retrieved");
    const pdf = await page.locator('a[href$=".pdf"]').first().getAttribute("href");
    if (!/^https:\/\/www\.publicationsduquebec\.gouv\.qc\.ca\/.+\.pdf$/.test(pdf ?? "")) throw new Error(`unexpected official link ${pdf}`);
  });

  await step("Quebec final regulation links to the draft it cites, and back", async () => {
    await page.goto(`${BASE}/app/regulatory?jurisdiction=CA-QC&type=regulation_final&q=${encodeURIComponent("revenus bruts annuels")}`);
    await page.locator('a[href^="/app/developments/"]').first().click();
    await page.waitForURL("**/app/developments/*");
    const draft = page.getByRole("link", { name: /Published as a draft on Jun(e)? 30, 2026, page 3882/ });
    await draft.waitFor({ timeout: 15000 });
    await draft.click();
    await page.waitForURL("**/app/developments/*");
    await page.getByRole("link", { name: /Made as a final regulation on Dec(ember)? 2, 2026/ }).waitFor({ timeout: 15000 });
  });

  await step("Quebec government news is searchable (accent-insensitive)", async () => {
    await page.goto(`${BASE}/app/search?q=${encodeURIComponent("autorite des marches publics")}`);
    await expectText(page, "AMP");
  });

  await step("map: pins from official text, place panel with evidence, link to detail and back", async () => {
    await page.goto(`${BASE}/app/map?period=all`);
    await expectText(page, "Places named");
    const pins = await page.locator("a.map-pin").count();
    if (pins < 5) throw new Error(`expected map pins, found ${pins}`);
    await expectText(page, "Federal developments apply across Canada");
    // Select a place from the accessible table (pins can overlap at national scale).
    const first = page.locator("table tbody tr a").first();
    const placeName = (await first.innerText()).trim();
    await first.click();
    await page.waitForURL(/place=/);
    const evidence = page.locator("main aside blockquote").first();
    await evidence.waitFor().catch(async (e) => { console.log("    at", page.url()); await shot(page, "map-fail"); throw e; });
    const quote = await evidence.innerText();
    if (!/Dateline|Named in text/.test(quote)) throw new Error("place panel shows no evidence");
    await shot(page, "map-place");
    await page.locator("aside a[href^='/app/developments/']").first().click();
    await page.waitForURL(/\/app\/developments\//);
    // The detail page lists the place with its passage and links back to the map.
    const back = page.locator("a[href^='/app/map?']", { hasText: placeName }).first();
    await back.waitFor({ timeout: 15000 });
    await back.click();
    await page.waitForURL(/\/app\/map\?/);
    await page.getByRole("link", { name: "Clear", exact: true }).waitFor({ timeout: 15000 });
    for (const view of ["quebec", "southern-quebec"]) {
      await page.goto(`${BASE}/app/map?period=all&view=${view}`);
      await expectText(page, "Places named");
    }
  });

  await step("regulatory page shows not-in-force notice", async () => {
    await page.goto(`${BASE}/app/regulatory`);
    await expectText(page, "not in force");
  });

  await step("settings: profile save recomputes relevance", async () => {
    await page.goto(`${BASE}/app/settings`);
    await page.locator("#keywords").fill("housing, infrastructure, procurement");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expectText(page, "Relevance scores recomputed", 30000);
  });

  await step("settings: notification preferences", async () => {
    await page.selectOption("#frequency", "weekly");
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expectText(page, "Notification preferences saved");
  });

  await step("settings: invite member (email not configured → link shown)", async () => {
    await page.fill("input[name=email][placeholder*=colleague]", `other+${stamp}@e2e.test`);
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expectText(page, "/invite/");
    inviteUrl = /https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/.exec(await page.locator("body").innerText())?.[0] ?? "";
    if (!inviteUrl) throw new Error("invitation link not found on page");
    await shot(page, "07-settings");
  });

  await step("report generation + PDF download", async () => {
    await page.goto(`${BASE}/app/reports`);
    await page.getByRole("button", { name: "Generate report" }).click();
    await page.waitForURL("**/app/reports/*", { timeout: 30000 });
    reportUrl = page.url().split(/[?#]/)[0];
    console.log("    report:", reportUrl);
    await expectText(page, "Policy intelligence report");
    await shot(page, "08-report");
    // Fetch from the page so the browser's own (Secure, httpOnly) session cookie is used.
    const pdf = await page.evaluate(async (u) => {
      const r = await fetch(u);
      const b = new Uint8Array(await r.arrayBuffer());
      return { status: r.status, type: r.headers.get("content-type"), head: String.fromCharCode(...b.slice(0, 4)), length: b.length };
    }, `${reportUrl}/pdf`);
    if (pdf.status !== 200) throw new Error(`PDF status ${pdf.status}`);
    if (pdf.head !== "%PDF") throw new Error(`not a PDF (${pdf.type})`);
    const body = { length: pdf.length };
    if (body.length < 2000) throw new Error("PDF suspiciously small");
  });

  await step("sources page shows status per source", async () => {
    await page.goto(`${BASE}/app/sources`);
    await expectText(page, "Operational");
    await expectText(page, "Planned — not connected");
    await shot(page, "09-sources");
  });

  await step("alerts page renders", async () => {
    await page.goto(`${BASE}/app/alerts`);
    await expectText(page, "Alerts");
  });

  await step("sign out, sign in again", async () => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL("**/login");
    await page.fill("#email", userA.email);
    await page.fill("#password", "wrong-password-123");
    await page.click("button[type=submit]");
    await expectText(page, "Invalid email or password");
    await page.fill("#password", userA.password);
    await page.click("button[type=submit]");
    await page.waitForURL(`${BASE}/app`);
  });

  await step("tenant isolation, then invitation acceptance + organization switch", async () => {
    const ctx2 = await browser.newContext();
    const p2 = await ctx2.newPage();
    await register(p2, { name: "Other Org", email: `other+${stamp}@e2e.test`, password: "another-password-9", company: `Other Co ${stamp}` });
    const r = await p2.goto(reportUrl);
    const txt = await p2.locator("body").innerText();
    if (r.status() !== 404 && !/not found|could not be found/i.test(txt)) throw new Error(`report visible to other org (status ${r.status()})`);
    const pdfStatus = await p2.evaluate(async (u) => (await fetch(u)).status, `${reportUrl}/pdf`);
    if (pdfStatus !== 404) throw new Error(`PDF visible to other org (status ${pdfStatus})`);

    // Same user now accepts the invitation into the first organization, then switches between both.
    await p2.goto(inviteUrl.replace(/^https?:\/\/[^/]+/, BASE));
    await p2.getByRole("button", { name: "Accept and join" }).click();
    await p2.waitForURL(`${BASE}/app`);
    const sidebar = p2.locator("aside");
    const activeOrg = async () => (await sidebar.innerText()).split("\n").find((l) => l.startsWith("E2E Construction") || l.startsWith("Other Co"));
    const switchTo = async (name) => {
      await sidebar.getByText("Switch organization").click();
      await sidebar.getByRole("button", { name: new RegExp(name) }).click();
      let now;
      for (let i = 0; i < 40 && (now = await activeOrg()) !== name; i++) await p2.waitForTimeout(250);
      if (now !== name) throw new Error(`active organization is "${now}", expected "${name}"`);
    };
    const orgA = `E2E Construction ${stamp}`, orgB = `Other Co ${stamp}`;
    if ((await activeOrg()) === orgA) { await switchTo(orgB); await switchTo(orgA); }
    else { await switchTo(orgA); await switchTo(orgB); await switchTo(orgA); }
    // As a member of the first organization (via the invitation), the report is now visible.
    const r2 = await p2.goto(reportUrl);
    if (r2.status() !== 200) throw new Error(`report not visible after joining (status ${r2.status()})`);
    await ctx2.close();
  });

  if (errors.length) console.log(`\nBrowser errors (${errors.length}):\n  ${[...new Set(errors)].slice(0, 10).join("\n  ")}`);
} catch {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "failure.png"), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} steps passed`);
  process.exitCode = failed ? 1 : 0;
}
