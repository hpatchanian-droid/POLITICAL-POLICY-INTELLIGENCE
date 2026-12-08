/**
 * PDF text extraction for official publications.
 *
 * Text is extracted only when the document permits it: a PDF can carry permission flags
 * (ISO 32000-1, table 22). If copying/extraction is not permitted, nothing is extracted
 * and the caller is told so — the restriction is respected, not worked around.
 */
import { getDocumentProxy } from "unpdf";

/** Bit 5 of the permission flags: "copy or otherwise extract text and graphics". */
const PERMISSION_COPY = 16;

export type PdfTextResult =
  | { status: "ok"; text: string; pages: number }
  | { status: "copy_not_permitted"; pages: number };

interface TextItemLike { str?: string; hasEOL?: boolean }

export async function extractPdfText(bytes: Uint8Array): Promise<PdfTextResult> {
  // pdf.js may transfer the buffer it is given; work on a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 }); // errors only, no font warnings
  try {
    // null = no restrictions. pdf.js returns the granted flags (a Set in current builds).
    const perms = (await pdf.getPermissions()) as Iterable<number> | null;
    if (perms && !new Set(perms).has(PERMISSION_COPY)) return { status: "copy_not_permitted", pages: pdf.numPages };
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      pages.push((content.items as TextItemLike[]).map((it) => (it.str ?? "") + (it.hasEOL ? "\n" : "")).join(""));
      page.cleanup();
    }
    return { status: "ok", text: pages.join("\n\f\n"), pages: pdf.numPages };
  } finally {
    await pdf.loadingTask.destroy();
  }
}
