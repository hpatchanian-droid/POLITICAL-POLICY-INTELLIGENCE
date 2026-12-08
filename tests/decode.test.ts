import { describe, expect, it } from "vitest";
import { decodeBody } from "@/lib/ingestion/http";

const enc = (s: string) => new TextEncoder().encode(s);

describe("decodeBody", () => {
  it("keeps a declared UTF-8 document intact even with one stray invalid byte", () => {
    const good = enc("Companies’ Creditors — Québec");
    const bytes = new Uint8Array([...good, 0xff, ...enc(" end")]);
    const out = decodeBody(bytes, "text/html; charset=UTF-8");
    expect(out).toContain("Companies’ Creditors — Québec");
    expect(out).not.toContain("â€");
  });

  it("detects undeclared windows-1252 content", () => {
    const bytes = new Uint8Array([0x51, 0x75, 0xe9, 0x62, 0x65, 0x63]); // "Québec" in cp1252
    expect(decodeBody(bytes, "text/html")).toBe("Québec");
  });

  it("treats undeclared but valid UTF-8 as UTF-8", () => {
    expect(decodeBody(enc("Assemblée nationale"), null)).toBe("Assemblée nationale");
  });

  it("honours a meta charset when the header has none", () => {
    const html = '<html><head><meta charset="iso-8859-1"></head><body>';
    const bytes = new Uint8Array([...enc(html), 0xe9, ...enc("</body>")]);
    expect(decodeBody(bytes, "text/html")).toContain("é");
  });

  it("strips a byte-order mark", () => {
    expect(decodeBody(new Uint8Array([0xef, 0xbb, 0xbf, ...enc("<rss>")]), "application/xml; charset=utf-8")).toBe("<rss>");
  });
});
