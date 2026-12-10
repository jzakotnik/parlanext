import { DOCUMENT_MAX_BYTES } from "./input-limits";

export class DocumentImportError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Liest auch Uploads ohne Content-Length nur bis zur erlaubten Größe ein. */
export async function readDocumentUpload(req: Request): Promise<File> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw new DocumentImportError("Bitte eine PDF- oder Word-Datei auswählen.", 415);
  }
  const maxBody = DOCUMENT_MAX_BYTES + 16 * 1024;
  const tooLarge = () => new DocumentImportError("Die Datei ist zu groß. Erlaubt ist höchstens 1 MB.", 413);
  if (Number(req.headers.get("content-length")) > maxBody) throw tooLarge();
  if (!req.body) throw new DocumentImportError("Keine Datei empfangen.");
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
  } catch { throw new DocumentImportError("Der Upload konnte nicht gelesen werden. Bitte die Datei erneut auswählen."); }
  const files = form.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File)) {
    throw new DocumentImportError("Bitte genau eine Datei auswählen.");
  }
  if (files[0].size > DOCUMENT_MAX_BYTES) throw tooLarge();
  return files[0];
}
