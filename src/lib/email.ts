/**
 * Transactional email. Every message is written to email_outbox first (audit trail,
 * retry, dedupe), then delivered via Resend when RESEND_API_KEY is set. Without a
 * provider, messages are marked 'skipped' — nothing is silently "sent".
 */
import { adminDb } from "./db";

export interface OutgoingEmail { to: string; subject: string; html: string; text: string; kind: string; userId?: string | null; orgId?: string | null }

export async function sendEmail(m: OutgoingEmail): Promise<{ id: string; status: "sent" | "failed" | "skipped" }> {
  const sql = adminDb();
  const [row] = await sql`
    insert into public.email_outbox (user_id, organization_id, to_email, subject, html, text_body, kind)
    values (${m.userId ?? null}, ${m.orgId ?? null}, ${m.to}, ${m.subject}, ${m.html}, ${m.text}, ${m.kind}) returning id`;
  const id = row.id as string;
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    await sql`update public.email_outbox set status = 'skipped', provider = 'none', error = 'No email provider configured (RESEND_API_KEY)' where id = ${id}`;
    if (process.env.NODE_ENV !== "production") console.info(`[email:dev] to=${m.to} subject="${m.subject}"\n${m.text}`);
    return { id, status: "skipped" };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM ?? "Northline <alerts@example.com>", to: [m.to], subject: m.subject, html: m.html, text: m.text }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
    await sql`update public.email_outbox set status = 'sent', provider = 'resend', provider_message_id = ${body.id ?? null}, sent_at = now() where id = ${id}`;
    return { id, status: "sent" };
  } catch (e) {
    await sql`update public.email_outbox set status = 'failed', provider = 'resend', error = ${(e as Error).message.slice(0, 500)} where id = ${id}`;
    return { id, status: "failed" };
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function emailLayout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f6fa;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0b1220">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border:1px solid #dde3ec;border-radius:8px">
<tr><td style="padding:18px 24px;border-bottom:1px solid #e6ebf2;font-weight:600;font-size:14px;letter-spacing:.04em">NORTHLINE · POLICY INTELLIGENCE</td></tr>
<tr><td style="padding:24px"><h1 style="font-size:18px;margin:0 0 16px">${escapeHtml(title)}</h1>${bodyHtml}</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e6ebf2;font-size:11px;color:#6b778c">You receive this because of your alert preferences. Manage them in Settings → Notifications.</td></tr>
</table></td></tr></table></body></html>`;
}
