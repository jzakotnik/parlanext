import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../src/app/api/import-pdf/route";
import { POST as check } from "../src/app/api/check/route";
import { MAX_QUERY_TEXT, DOCUMENT_MAX_BYTES, PDF_MAX_PAGES } from "../src/lib/input-limits";
import { extractPdfText } from "../src/lib/pdf-import";
import { DocumentImportError } from "../src/lib/document-upload";
import { makePdf } from "./helpers/pdf";

function upload(bytes: Uint8Array<ArrayBuffer>, name = "fragen.pdf", type = "application/pdf") {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  return new Request("http://localhost/api/import-pdf", { method: "POST", body: form });
}

test("PDF-Upload extrahiert mehrere Seiten in Reihenfolge, inklusive Umlauten", async () => {
  const response = await POST(upload(makePdf(["1. Welche Länder wurden unterstützt?", "2. Wie hoch waren die Zusagen?"])));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    text: "1. Welche Länder wurden unterstützt?\n\n2. Wie hoch waren die Zusagen?",
    pages: 2, emptyPages: 0,
  });
});

test("PDF-Inhalt wird auch ohne passenden Browser-MIME-Typ erkannt", async () => {
  const response = await POST(upload(makePdf(["Welche Vorhaben?"]), "FRAGEN.PDF", "application/octet-stream"));
  assert.equal(response.status, 200);
});

test("Leere Bildseiten werden gemeldet; auslesbare Seiten bleiben erhalten", async () => {
  const result = await extractPdfText(makePdf(["", "Welche Vorhaben?", ""]));
  assert.deepEqual(result, { text: "Welche Vorhaben?", pages: 3, emptyPages: 2 });
});

test("PDF ohne Textebene liefert einen verständlichen OCR-Hinweis", async () => {
  const response = await POST(upload(makePdf([""])));
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /Texterkennung \(OCR\)/);
});

test("Falsche Dateiinhalte und beschädigte PDFs werden abgewiesen", async () => {
  const fake = await POST(upload(new TextEncoder().encode("Dies ist keine PDF")));
  assert.equal(fake.status, 415);
  const broken = await POST(upload(new TextEncoder().encode("%PDF-1.7\nkaputt")));
  assert.equal(broken.status, 422);
  assert.match((await broken.json()).error, /intakte PDF/);
});

test("Seiten- und Dateigrößenlimits gelten auch serverseitig", async () => {
  await assert.rejects(extractPdfText(makePdf(Array(PDF_MAX_PAGES + 1).fill("Frage?"))),
    (e: unknown) => e instanceof DocumentImportError && e.status === 413);
  const response = await POST(upload(new Uint8Array(DOCUMENT_MAX_BYTES + 1)));
  assert.equal(response.status, 413);
});

test("Fehlende, mehrfache und fehlerhafte Uploadfelder werden abgewiesen", async () => {
  for (const form of [new FormData(), (() => {
    const form = new FormData();
    form.append("file", "kein Dateiobjekt");
    return form;
  })(), (() => {
    const form = new FormData();
    form.append("file", new File([makePdf(["Frage?"])], "a.pdf"));
    form.append("file", new File([makePdf(["Frage?"])], "b.pdf"));
    return form;
  })()]) {
    const response = await POST(new Request("http://localhost/api/import-pdf", { method: "POST", body: form }));
    assert.equal(response.status, 400);
  }
  const response = await POST(new Request("http://localhost/api/import-pdf", {
    method: "POST", body: "broken", headers: { "Content-Type": "multipart/form-data; boundary=missing" },
  }));
  assert.equal(response.status, 400);
});

test("Uploadlimit greift auch bei gestreamten Requests ohne Content-Length", async () => {
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(DOCUMENT_MAX_BYTES + 16 * 1024 + 1)); controller.close(); },
  });
  const request = new Request("http://localhost/api/import-pdf", {
    method: "POST", body, duplex: "half", headers: { "Content-Type": "multipart/form-data; boundary=test" },
  } as RequestInit);
  const response = await POST(request);
  assert.equal(response.status, 413);
});

test("Lange PDF-Texte werden vollständig zur Bearbeitung zurückgegeben", async () => {
  const lines = Array.from({ length: 40 }, () => "Welche Vorhaben finanziert die KfW?");
  const pages = Array.from({ length: 10 }, () => lines.join("\n"));
  const response = await POST(upload(makePdf(pages)));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert(result.text.length > MAX_QUERY_TEXT);
  assert.equal(result.text.match(/Welche Vorhaben/g).length, 400);
});

test("Die Prüfung weist überlange Texte ab, statt Fragen still abzuschneiden", async () => {
  const response = await check(new Request("http://localhost/api/check", {
    method: "POST", body: JSON.stringify({ text: "x".repeat(MAX_QUERY_TEXT + 1) }),
    headers: { "Content-Type": "application/json" },
  }));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /12.000 Zeichen/);
});
