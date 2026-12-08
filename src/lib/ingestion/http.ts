/**
 * Polite HTTP client for official sources: identifies itself, enforces a
 * per-host minimum interval, times out, retries transient failures with
 * backoff, and decodes legacy charsets used by some government sites.
 */
const lastRequestAt = new Map<string, number>();
const MIN_INTERVAL_MS = Number(process.env.INGEST_MIN_INTERVAL_MS ?? 400);

export class FetchError extends Error {
  constructor(message: string, public readonly url: string, public readonly status?: number) {
    super(message);
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function throttle(url: string) {
  const host = new URL(url).host;
  const last = lastRequestAt.get(host) ?? 0;
  const wait = last + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt.set(host, Date.now());
}

function decode(buf: ArrayBuffer, contentType: string | null): string {
  const bytes = new Uint8Array(buf);
  let charset = /charset=([\w-]+)/i.exec(contentType ?? "")?.[1]?.toLowerCase();
  if (!charset) {
    const head = new TextDecoder("latin1").decode(bytes.slice(0, 2048));
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]?.toLowerCase()
      ?? /<\?xml[^>]+encoding=["']([\w-]+)/i.exec(head)?.[1]?.toLowerCase();
  }
  if (!charset || charset === "utf-8" || charset === "utf8") {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
    } catch {
      return new TextDecoder("windows-1252").decode(bytes);
    }
  }
  try {
    return new TextDecoder(charset).decode(bytes).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export interface FetchOptions { timeoutMs?: number; retries?: number; accept?: string }

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  const { timeoutMs = 30000, retries = 2, accept = "*/*" } = opts;
  const ua = process.env.INGEST_USER_AGENT ?? "NorthlinePolicyIntelligence/0.1 (official-source monitoring)";
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await throttle(url);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: { "user-agent": ua, accept }, signal: ctrl.signal, redirect: "follow" });
      if (res.status === 429 || res.status >= 500) throw new FetchError(`HTTP ${res.status}`, url, res.status);
      if (!res.ok) throw Object.assign(new FetchError(`HTTP ${res.status}`, url, res.status), { permanent: true });
      return decode(await res.arrayBuffer(), res.headers.get("content-type"));
    } catch (e) {
      lastErr = e;
      if ((e as { permanent?: boolean }).permanent) break;
      if (attempt < retries) await sleep(1000 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastErr instanceof FetchError) throw lastErr;
  throw new FetchError(`Request failed: ${(lastErr as Error)?.message ?? lastErr}`, url);
}

export async function fetchJson<T = unknown>(url: string, opts: FetchOptions = {}): Promise<T> {
  const text = await fetchText(url, { ...opts, accept: "application/json" });
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new FetchError("Response was not valid JSON (source format may have changed)", url);
  }
}
