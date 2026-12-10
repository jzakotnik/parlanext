import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { erkenneInstitutionen } from "../src/lib/institutions";
import { env } from "../src/lib/env";
import { browseAntworten, searchAntworten, searchMitKfw } from "../src/lib/search";
import { POST } from "../src/app/api/search/route";
import { loadDocuments, writeInstitutionIndex } from "../src/lib/store";

test("Institutionen werden ausdrücklich erkannt, mit Wortgrenzen und üblichen Schreibweisen", () => {
  assert.deepEqual(erkenneInstitutionen("Die KfW-Entwicklungsbank fördert Vorhaben."), ["kfw", "entwicklungsbank"]);
  assert.deepEqual(erkenneInstitutionen("Die KfW-\nEntwicklungsbank und KfW IPEX-Bank berichten."), ["kfw", "ipex", "entwicklungsbank"]);
  assert.deepEqual(erkenneInstitutionen("DEG – Deutsche Investitions- und Entwicklungsgesellschaft"), ["deg"]);
  assert.deepEqual(erkenneInstitutionen("Die Deutsche Investitions und Entwicklungsgesellschaft berichtet."), ["deg"]);
  assert.deepEqual(erkenneInstitutionen("Kreditanstalt für Wiederaufbau"), ["kfw"]);
  assert.deepEqual(erkenneInstitutionen("Die Asiatische Entwicklungsbank. BankfWirtschaft. Degeneration. IPEXtra."), []);
});

test("Stöbern filtert vor der Seitenauswahl im gesamten Bestand und lädt keine Vektoren", async (t) => {
  const saved = { ...env };
  const root = fs.mkdtempSync("/tmp/opencode/browse-");
  const cache = globalThis as { __store?: unknown; __documents?: unknown };
  try {
    Object.assign(env, { dataDir: root, apiKey: undefined, endpoint: undefined, chatDeployment: undefined, embeddingDeployment: undefined });
    cache.__store = undefined; cache.__documents = undefined;
    fs.mkdirSync(path.join(root, "index/texts"), { recursive: true });
    fs.mkdirSync(path.join(root, "kleine_anfragen"));
    const docs = Array.from({ length: 125 }, (_, i) => ({
      id: String(i), dokumentnummer: `21/${i}`, drucksachetyp: "Antwort",
      vorgangstyp: i === 124 ? "Große Anfrage" : "Kleine Anfrage",
      titel: `Antwort ${i}`, datum: new Date(Date.UTC(2026, 0, 125 - i)).toISOString().slice(0, 10),
    }));
    const bodies = docs.map((_, i) => `${"Allgemeiner Bericht. ".repeat(60)} ${
      i === 0 ? "KfW" : i === 5 || i === 124 ? "DEG" : i === 120 ? "KfW IPEX-Bank" : i === 121 ? "KfW Entwicklungsbank" : "Asiatische Entwicklungsbank"
    }`);
    docs.forEach((d, i) => fs.writeFileSync(path.join(root, "index/texts", `${d.id}.txt`), bodies[i]));
    fs.writeFileSync(path.join(root, "kleine_anfragen/metadaten.jsonl"), docs.map((d) => JSON.stringify(d)).join("\n"));
    fs.writeFileSync(path.join(root, "index/manifest.json"), JSON.stringify({ docs: docs.map((d) => d.id), chunks: 125, dim: 2 }));

    await t.test("Erster Aufruf liefert die neuesten Antworten samt vollständiger Anzahl ohne Suchindex im Speicher", async () => {
      const response = await POST(new Request("http://localhost/api/search", {
        method: "POST", body: JSON.stringify({ query: "", filter: { kfwRelevanz: true }, limit: 20 }),
      }));
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.mode, "browse");
      assert.equal(result.total, 125);
      assert.equal(result.hits.length, 20);
      assert.equal(result.hits[0].id, "0");
      assert.equal(result.hits[0].relevanz, 0);
      assert.equal(cache.__store, undefined);
      // Keine vectors.f32 vorhanden: ein versehentlicher Hybrid-Suchlauf würde scheitern.
      assert.equal((await searchMitKfw("   ", { kfwRelevanz: true }, 20)).length, 20);
      assert.equal(cache.__store, undefined);
    });

    await t.test("IPEX/DEG/Entwicklungsbank werden auch jenseits der ersten 100 Dokumente gefunden", () => {
      assert.deepEqual(browseAntworten({ institutionen: ["ipex"] }).hits.map((h) => h.id), ["120"]);
      assert.deepEqual(browseAntworten({ institutionen: ["entwicklungsbank"] }).hits.map((h) => h.id), ["121"]);
      assert.deepEqual(browseAntworten({ institutionen: ["deg"] }).hits.map((h) => h.id), ["5", "124"]);
      assert.deepEqual(browseAntworten({ institutionen: ["kfw"] }).hits.map((h) => h.id), ["0", "120", "121"]);
      assert.equal(cache.__store, undefined);
    });

    await t.test("Mehrfachauswahl wirkt als ODER, Anfragetyp und Datum schränken zusätzlich ein", () => {
      assert.deepEqual(browseAntworten({ institutionen: ["ipex", "deg"] }).hits.map((h) => h.id), ["5", "120", "124"]);
      assert.deepEqual(browseAntworten({ institutionen: ["ipex", "deg"], typ: "Große Anfrage" }).hits.map((h) => h.id), ["124"]);
      assert.deepEqual(browseAntworten({ institutionen: ["deg"], von: docs[5].datum }).hits.map((h) => h.id), ["5"]);
    });

    await t.test("Seitennavigation liefert weitere Dokumente ohne Überschneidung", () => {
      const first = browseAntworten({}, 100);
      const second = browseAntworten({}, 100, 100);
      assert.equal(first.hits.length, 100);
      assert.equal(second.hits.length, 25);
      assert.equal(first.total, 125);
      assert.equal(second.total, 125);
      assert.equal(new Set([...first.hits, ...second.hits].map((h) => h.id)).size, 125);
    });

    await t.test("Institutionen stammen aus dem Volltext, auch wenn die Vorschau sie nicht enthält", () => {
      const hit = browseAntworten({ institutionen: ["ipex"] }).hits[0];
      assert(!hit.passage.includes("IPEX"));
      assert.deepEqual(hit.institutionen, ["kfw", "ipex"]);
    });

    await t.test("Vorbereitete Nennungen überstehen einen Neustart und veralten bei geändertem Bestand", () => {
      writeInstitutionIndex();
      cache.__documents = undefined;
      assert.deepEqual(loadDocuments()!.docs.get("120")?.institutionen, ["kfw", "ipex"]);
      const file = path.join(root, "kleine_anfragen/metadaten.jsonl");
      const original = fs.readFileSync(file, "utf8");
      fs.appendFileSync(file, "\n");
      assert.equal(loadDocuments()!.docs.get("120")?.institutionen, undefined);
      assert.deepEqual(browseAntworten({ institutionen: ["ipex"] }).hits.map((h) => h.id), ["120"]);
      fs.writeFileSync(file, original);
    });

    await t.test("Auch die ausdrückliche Suche berücksichtigt Institutionen vor der Trefferbegrenzung", async () => {
      fs.writeFileSync(path.join(root, "index/chunks.jsonl"), docs.map((d, i) => JSON.stringify({ doc: d.id, ord: 0, content: bodies[i] })).join("\n"));
      fs.writeFileSync(path.join(root, "index/vectors.f32"), Buffer.from(new Float32Array(250).buffer));
      const hits = await searchAntworten("Bericht", { institutionen: ["ipex", "deg"] }, 100);
      assert.deepEqual(hits.map((h) => h.id).sort(), ["120", "124", "5"]);
    });

    await t.test("Ungültige Institutionen und Offsets liefern klare API-Fehler", async () => {
      for (const body of [{ filter: { institutionen: ["unbekannt"] } }, { offset: -1 }, { query: null }]) {
        const response = await POST(new Request("http://localhost/api/search", { method: "POST", body: JSON.stringify(body) }));
        assert.equal(response.status, 400);
      }
    });
  } finally {
    Object.assign(env, saved); cache.__store = undefined; cache.__documents = undefined;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
