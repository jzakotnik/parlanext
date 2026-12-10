import { Worker } from "node:worker_threads";
import "word-extractor"; // Erhält die Worker-Abhängigkeiten im Next.js-Deployment.
import { DOCUMENT_MAX_BYTES } from "./input-limits";
import { DocumentImportError } from "./document-upload";

// Eigener Worker: beschädigte DOC-Strukturen oder stark komprimierte DOCX-Dateien
// dürfen die App nicht blockieren. Der Parser bekommt nur die hochgeladenen Bytes.
const workerCode = `
  const { parentPort, workerData } = require("node:worker_threads");
  const WordExtractor = require("word-extractor");
  (async () => {
    const document = await new WordExtractor().extract(Buffer.from(workerData.bytes));
    const text = [
      document.getBody({ filterUnicode: false }),
      document.getTextboxes({ includeHeadersAndFooters: false, filterUnicode: false }),
      document.getFootnotes({ filterUnicode: false }),
      document.getEndnotes({ filterUnicode: false }),
    ].map(value => value.replace(/\\u0000/g, "").trim()).filter(Boolean).join("\\n\\n");
    parentPort.postMessage({ text });
  })().catch(() => parentPort.postMessage({ error: true }));
`;

export async function extractWordText(bytes: Uint8Array) {
  if (bytes.byteLength > DOCUMENT_MAX_BYTES) {
    throw new DocumentImportError("Die Word-Datei ist zu groß. Erlaubt ist höchstens 1 MB.", 413);
  }
  const buffer = Buffer.from(bytes);
  const isDoc = buffer.subarray(0, 8).equals(Buffer.from("d0cf11e0a1b11ae1", "hex"));
  const isDocx = buffer.subarray(0, 4).equals(Buffer.from("504b0304", "hex"));
  if (!isDoc && !isDocx) {
    throw new DocumentImportError("Bitte eine gültige Word-Datei (.docx oder .doc) hochladen.", 415);
  }
  const unreadable = () => new DocumentImportError("Die Word-Datei konnte nicht gelesen werden. Bitte eine intakte Datei ohne Passwort hochladen oder sie in Word erneut als .docx speichern.", 422);
  const worker = new Worker(workerCode, {
    eval: true,
    workerData: { bytes },
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const text = await new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => reject(new DocumentImportError("Die Word-Datei ist zu aufwendig zum Einlesen. Bitte die benötigten Fragen in einer kleineren Datei speichern.", 422)), 15000);
      worker.once("message", (result: { text?: string; error?: boolean }) => {
        if (result.error || typeof result.text !== "string") reject(unreadable());
        else resolve(result.text);
      });
      worker.once("error", () => reject(unreadable()));
      worker.once("exit", () => reject(unreadable()));
    });
    if (!text) {
      throw new DocumentImportError("Diese Word-Datei enthält keinen auslesbaren Text. Bitte die Fragen als Text einfügen; bei eingebetteten Scans ist zuerst eine Texterkennung (OCR) nötig.", 422);
    }
    return { text };
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
