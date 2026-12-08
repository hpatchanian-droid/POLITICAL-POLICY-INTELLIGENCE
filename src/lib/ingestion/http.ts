/**
 * Polite HTTP client for official sources: identifies itself, enforces a
 * per-host minimum interval, obeys robots.txt, times out, retries transient
 * failures with backoff (honouring Retry-After), and decodes legacy charsets
 * used by some government sites.
 */
import { robotsAllows } from "./robots";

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

/** Counts well-formed UTF-8 multi-byte sequences and bytes that cannot be UTF-8. */
function utf8Evidence(bytes: Uint8Array): { valid: number; invalid: number } {
  let valid = 0, invalid = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 0x80) continue;
    const len = b >= 0xf0 && b < 0xf8 ? 4 : b >= 0xe0 ? 3 : b >= 0xc2 && b < 0xe0 ? 2 : 0;
    let ok = len > 0 && i + len <= bytes.length;
    for (let k = 1; ok && k < len; k++) ok = (bytes[i + k] & 0xc0) === 0x80;
    if (ok) { valid++; i += len - 1; } else invalid++;
  }
  return { valid, invalid };
}

/**
 * Decodes a response body. A declared UTF-8 charset is honoured even if a stray invalid
 * byte is present (it becomes U+FFFD) — falling back to windows-1252 for the whole
 * document would corrupt every accented character and typographic quote. Undeclared
 * bodies are treated as UTF-8 unless they are clearly a legacy single-byte encoding.
 */
export function decodeBody(buf: ArrayBuffer | Uint8Array, contentType: string | null): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let charset = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1]?.toLowerCase();
  if (!charset) {
    const head = new TextDecoder("latin1").decode(bytes.slice(0, 2048));
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]?.toLowerCase()
      ?? /<\?xml[^>]+encoding=["']([\w-]+)/i.exec(head)?.[1]?.toLowerCase();
  }
  const strip = (t: string) => t.replace(/^\uFEFF/, "");
  if (charset === "utf-8" || charset === "utf8") return strip(new TextDecoder("utf-8").decode(bytes));
  if (!charset) {
    const { valid, invalid } = utf8Evidence(bytes);
    if (invalid > 0 && invalid > valid) return new TextDecoder("windows-1252").decode(bytes);
    return strip(new TextDecoder("utf-8").decode(bytes));
  }
  try {
    return strip(new TextDecoder(charset).decode(bytes));
  } catch {
    return strip(new TextDecoder("utf-8").decode(bytes));
  }
}

export interface FetchOptions { timeoutMs?: number; retries?: number; accept?: string }

/** Parses a Retry-After header (seconds or HTTP date) into milliseconds, capped at 2 minutes. */
export function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const secs = Number(header);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(header) - Date.now();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.min(ms, 120_000);
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  const { bytes, contentType } = await fetchBytes(url, opts);
  return decodeBody(bytes, contentType);
}

/**
 * Fetches a resource as bytes, with the same robots.txt check, throttle and retry rules
 * as fetchText. `maxBytes` rejects oversized responses instead of buffering them.
 */
export async function fetchBytes(url: string, opts: FetchOptions & { maxBytes?: number } = {}): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  const { timeoutMs = 30000, retries = 2, accept = "*/*", maxBytes } = opts;
  const ua = process.env.INGEST_USER_AGENT ?? "NorthlinePolicyIntelligence/0.1 (official-source monitoring)";
  const throttledFetch: typeof fetch = async (input, init) => {
    await throttle(String(input));
    return fetch(input, init);
  };
  if (!(await robotsAllows(url, ua, throttledFetch))) {
    throw new FetchError("Disallowed by the site's robots.txt (or robots.txt temporarily unavailable)", url);
  }
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await throttle(url);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let waitMs: number | null = null;
    try {
      const res = await fetch(url, { headers: { "user-agent": ua, accept }, signal: ctrl.signal, redirect: "follow" });
      if (res.status === 429 || res.status >= 500) {
        waitMs = retryAfterMs(res.headers.get("retry-after"));
        throw new FetchError(`HTTP ${res.status}`, url, res.status);
      }
      if (!res.ok) throw Object.assign(new FetchError(`HTTP ${res.status}`, url, res.status), { permanent: true });
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (maxBytes && declared > maxBytes) {
        throw Object.assign(new FetchError(`Response too large (${declared} bytes)`, url, res.status), { permanent: true });
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (maxBytes && bytes.byteLength > maxBytes) {
        throw Object.assign(new FetchError(`Response too large (${bytes.byteLength} bytes)`, url, res.status), { permanent: true });
      }
      return { bytes, contentType: res.headers.get("content-type") };
    } catch (e) {
      lastErr = e;
      if ((e as { permanent?: boolean }).permanent) break;
      if (attempt < retries) await sleep(waitMs ?? 1000 * 2 ** attempt);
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
