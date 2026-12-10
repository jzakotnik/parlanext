import { extractText, getDocumentProxy } from "unpdf";
import { DOCUMENT_MAX_BYTES, PDF_MAX_PAGES } from "./input-limits";
import { DocumentImportError } from "./document-upload";

export async function extractPdfText(bytes: Uint8Array) {
  if (bytes.byteLength > DOCUMENT_MAX_BYTES) {
    throw new DocumentImportError("Die PDF ist zu groß. Erlaubt ist höchstens 1 MB.", 413);
  }
  // Manche PDFs enthalten vor dem PDF-Header noch eine kurze Präambel.
  if (!Buffer.from(bytes.subarray(0, 1024)).includes(Buffer.from("%PDF-"))) {
    throw new DocumentImportError("Die Datei ist keine gültige PDF.", 415);
  }
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    pdf = await getDocumentProxy(bytes, { verbosity: 0 });
    if (pdf.numPages > PDF_MAX_PAGES) {
      throw new DocumentImportError(`Die PDF hat zu viele Seiten. Bitte höchstens ${PDF_MAX_PAGES} Seiten hochladen.`, 413);
    }
    const { text: pages, totalPages } = await extractText(pdf, { mergePages: false });
    const cleaned = pages.map((page) => page.replace(/\u0000/g, "").trim());
    const text = cleaned.filter(Boolean).join("\n\n");
    if (!text) {
      throw new DocumentImportError("Diese PDF enthält keinen auslesbaren Text. Bei gescannten Dokumenten bitte zuerst eine Texterkennung (OCR) durchführen oder die Fragen als Text einfügen.", 422);
    }
    return { text, pages: totalPages, emptyPages: cleaned.filter((page) => !page).length };
  } catch (e) {
    if (e instanceof DocumentImportError) throw e;
    if (e instanceof Error && e.name === "PasswordException") {
      throw new DocumentImportError("Diese PDF ist passwortgeschützt. Bitte eine Version ohne Passwort hochladen.", 422);
    }
    throw new DocumentImportError("Die PDF konnte nicht gelesen werden. Bitte eine intakte PDF-Datei hochladen.", 422);
  } finally { await pdf?.loadingTask.destroy(); }
}
