import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { POST } from "../src/app/api/import-word/route";
import { DOCUMENT_MAX_BYTES, MAX_QUERY_TEXT } from "../src/lib/input-limits";
import { extractWordText } from "../src/lib/word-import";
import { makeDocx, makeZip } from "./helpers/word";

function upload(bytes: Uint8Array, name = "fragen.docx", type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
  const form = new FormData();
  form.append("file", new File([Uint8Array.from(bytes)], name, { type }));
  return new Request("http://localhost/api/import-word", { method: "POST", body: form });
}

test("DOCX-Upload erhält Fragen, Absätze, Umlaute und Tabellentext", async () => {
  const response = await POST(upload(makeDocx(["1. Welche Länder?", "2. Welche Förderung & für wen?"], `
    <w:tbl><w:tr>
      <w:tc><w:p><w:r><w:t>3. Welche Vorhaben?</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Zeitraum 2020–2024</w:t></w:r></w:p></w:tc>
    </w:tr></w:tbl>`)));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { text } = await response.json();
  assert.match(text, /^1\. Welche Länder\?\n2\. Welche Förderung & für wen\?/);
  assert.match(text, /3\. Welche Vorhaben\?\s+Zeitraum 2020–2024/);
});

test("Alte DOC-Dateien werden mit Unicode eingelesen", async () => {
  const bytes = await readFile(new URL("./fixtures/word/legacy.doc", import.meta.url));
  const response = await POST(upload(bytes, "fragen.doc", "application/msword"));
  assert.equal(response.status, 200);
  const { text } = await response.json();
  assert.match(text, /A second test of reviewing/);
  assert.match(text, /😀 ∀/u);
  assert.match(text, /This text has been inserted/);
});

test("DOCX funktioniert auch mit großgeschriebener Endung und ohne MIME-Typ", async () => {
  const response = await POST(upload(makeDocx(["Welche Länder?"]), "FRAGEN.DOCX", ""));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, "Welche Länder?");
});

test("Gelöschte Überarbeitungen werden nicht als Fragen übernommen", async () => {
  const { text } = await extractWordText(makeDocx(["Aktuelle Frage?"], `
    <w:p><w:del><w:r><w:delText>Verworfene Frage?</w:delText></w:r></w:del></w:p>
    <w:p><w:ins><w:r><w:t>Neue Frage?</w:t></w:r></w:ins></w:p>`));
  assert.match(text, /Aktuelle Frage/);
  assert.match(text, /Neue Frage/);
  assert.doesNotMatch(text, /Verworfene/);
});

test("Dateien ohne Text sowie umbenannte ZIPs werden verständlich abgewiesen", async () => {
  const empty = await POST(upload(makeDocx([])));
  assert.equal(empty.status, 422);
  assert.match((await empty.json()).error, /keinen auslesbaren Text/);
  const zip = await POST(upload(makeZip({ "hello.txt": "Kein Word-Dokument" })));
  assert.equal(zip.status, 422);
  const fake = await POST(upload(new TextEncoder().encode("Kein Word-Dokument")));
  assert.equal(fake.status, 415);
});

test("Beschädigte DOC-/DOCX-Dateien beenden nur ihren Import, nicht den Server", async () => {
  for (const bytes of [
    Uint8Array.from(Buffer.from("d0cf11e0a1b11ae1", "hex")),
    Uint8Array.from(Buffer.from("504b0304", "hex")),
    makeDocx(["Frage?"], "<w:p><w:r>"),
  ]) {
    const response = await POST(upload(bytes));
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, /ohne Passwort/);
  }
  assert.equal((await extractWordText(makeDocx(["Weiterhin erreichbar?"]))).text, "Weiterhin erreichbar?");
});

test("Lange Word-Texte bleiben vollständig für die Bearbeitung erhalten", async () => {
  const paragraphs = Array.from({ length: 500 }, (_, i) => `${i + 1}. Welche Vorhaben finanziert die KfW?`);
  const { text } = await extractWordText(makeDocx(paragraphs));
  assert(text.length > MAX_QUERY_TEXT);
  assert.equal(text.match(/Welche Vorhaben/g)?.length, 500);
  assert(text.endsWith(paragraphs[499]));
});

test("Word-Dateien unterliegen demselben serverseitigen Uploadlimit", async () => {
  const tooLarge = await POST(upload(new Uint8Array(DOCUMENT_MAX_BYTES + 1)));
  assert.equal(tooLarge.status, 413);
  const missing = await POST(new Request("http://localhost/api/import-word", { method: "POST", body: new FormData() }));
  assert.equal(missing.status, 400);
});
