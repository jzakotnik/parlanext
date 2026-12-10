import { extractText, getDocumentProxy } from "unpdf";
import { PDF_MAX_BYTES, PDF_MAX_PAGES } from "./input-limits";

export class PdfImportError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Liest auch Uploads ohne Content-Length nur bis zur erlaubten Größe ein. */
export async function readPdfUpload(req: Request): Promise<Uint8Array> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw new PdfImportError("Bitte eine PDF-Datei auswählen.", 415);
  }
  const maxBody = PDF_MAX_BYTES + 16 * 1024; // Platz für Multipart-Header
  const tooLarge = () => new PdfImportError("Die PDF ist zu groß. Erlaubt ist höchstens 1 MB.", 413);
  if (Number(req.headers.get("content-length")) > maxBody) throw tooLarge();
  if (!req.body) throw new PdfImportError("Keine PDF-Datei empfangen.");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBody) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let form: FormData;
  try {
    form = await new Response(Buffer.concat(chunks), { headers: { "Content-Type": contentType } }).formData();
  } catch { throw new PdfImportError("Der Upload konnte nicht gelesen werden. Bitte die PDF erneut auswählen."); }
  const files = form.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File)) {
    throw new PdfImportError("Bitte genau eine PDF-Datei auswählen.");
  }
  if (files[0].size > PDF_MAX_BYTES) throw tooLarge();
  return new Uint8Array(await files[0].arrayBuffer());
}

export async function extractPdfText(bytes: Uint8Array) {
  if (bytes.byteLength > PDF_MAX_BYTES) {
    throw new PdfImportError("Die PDF ist zu groß. Erlaubt ist höchstens 1 MB.", 413);
  }
  // Manche PDFs enthalten vor dem PDF-Header noch eine kurze Präambel.
  if (!Buffer.from(bytes.subarray(0, 1024)).includes(Buffer.from("%PDF-"))) {
    throw new PdfImportError("Die Datei ist keine gültige PDF.", 415);
  }
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    pdf = await getDocumentProxy(bytes, { verbosity: 0 });
    if (pdf.numPages > PDF_MAX_PAGES) {
      throw new PdfImportError(`Die PDF hat zu viele Seiten. Bitte höchstens ${PDF_MAX_PAGES} Seiten hochladen.`, 413);
    }
    const { text: pages, totalPages } = await extractText(pdf, { mergePages: false });
    const cleaned = pages.map((page) => page.replace(/\u0000/g, "").trim());
    const text = cleaned.filter(Boolean).join("\n\n");
    if (!text) {
      throw new PdfImportError("Diese PDF enthält keinen auslesbaren Text. Bei gescannten Dokumenten bitte zuerst eine Texterkennung (OCR) durchführen oder die Fragen als Text einfügen.", 422);
    }
    return { text, pages: totalPages, emptyPages: cleaned.filter((page) => !page).length };
  } catch (e) {
    if (e instanceof PdfImportError) throw e;
    if (e instanceof Error && e.name === "PasswordException") {
      throw new PdfImportError("Diese PDF ist passwortgeschützt. Bitte eine Version ohne Passwort hochladen.", 422);
    }
    throw new PdfImportError("Die PDF konnte nicht gelesen werden. Bitte eine intakte PDF-Datei hochladen.", 422);
  } finally { await pdf?.loadingTask.destroy(); }
}
