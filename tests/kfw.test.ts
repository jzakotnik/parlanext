import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { kandidatenFilter, kfwHeuristik, kfwSuchvarianten, mergeHit, passagen, belegVerifiziert, sortiereKfw } from "../src/lib/kfw-profile";
import { validiereKfw, bewerteKfw } from "../src/lib/kfw";
import { env } from "../src/lib/env";
import { searchAntworten, searchMitKfw } from "../src/lib/search";
import type { Hit } from "../src/lib/types";

const indirekt = "Die Verpflichtungsermächtigungen für die Finanzielle Zusammenarbeit im Einzelplan 23 werden gekürzt.";
const hit = (passage: string, id = "1"): Hit => ({
  id, passage, dokumentnummer: `21/${id}`, titel: "Antwort der Bundesregierung",
  datum: "2026-06-01", vorgangstyp: "Kleine Anfrage", tags: [], pdf_url: null, relevanz: 0.6,
});
const urteil = (zitat: string | null, stufe = "indirekt") => ({
  index: 0, stufe, zitat, themen: ["Haushalt und Finanzielle Zusammenarbeit"],
  begruendung: "Ein geringerer Zusagerahmen könnte künftige Finanzierungen begrenzen; eine konkrete KfW-Beteiligung wird nicht genannt.",
});

test("Fachprofil erkennt indirekten Haushaltshinweis ohne KfW-Nennung", () => {
  const result = kfwHeuristik(hit(indirekt));
  assert.equal(result.stufe, "indirekt");
  assert.equal(result.bewertung, "heuristik");
  assert.equal(result.zitat, indirekt);
  assert.match(result.begruendung, /nicht belegt/);
});

test("Klimaschutz allein und andere Entwicklungsbanken sind kein direkter oder indirekter Beleg", () => {
  assert.equal(kfwHeuristik(hit("Der Klimaschutz ist eine wichtige Aufgabe.")).stufe, "thematisch");
  assert.equal(kfwHeuristik(hit("Die Asiatische Entwicklungsbank fördert Projekte.")).stufe, "keine");
  assert.equal(kfwHeuristik(hit("Die KfW finanziert Vorhaben der Finanziellen Zusammenarbeit.")).stufe, "direkt");
  assert.notEqual(kfwHeuristik(hit("Die BankfWirtschaft hat Mittel zugesagt.")).stufe, "direkt");
});

test("Erweiterter Modus hebt nur den KfW-Tag auf und erhält andere Filter", () => {
  const f = { tags: ["kfw", "bmz"], von: "2026-01-01", bis: "2026-12-31", typ: "Kleine Anfrage" };
  assert.deepEqual(kandidatenFilter(f), f);
  assert.deepEqual(kandidatenFilter({ ...f, kfwRelevanz: true }), { ...f, tags: ["bmz"], kfwRelevanz: true });
  assert.deepEqual(f.tags, ["kfw", "bmz"]);
});

test("Suchvarianten bewahren Land und Zeitraum ohne KfW-Namen", () => {
  const variants = kfwSuchvarianten("KfW Wasserversorgung Senegal 2024");
  assert(variants.length > 0);
  for (const v of variants) {
    assert.match(v, /Senegal 2024/);
    assert.doesNotMatch(v, /KfW/);
  }
  assert(kfwSuchvarianten("").some((v) => v.includes("Verpflichtungsermächtigungen")));
});

test("Mehrere Passagen bleiben zusammen und ein Beleg in Passage zwei wird akzeptiert", () => {
  const a = hit("Die Bundesregierung berichtet über Entwicklungszusammenarbeit.");
  const b = { ...hit(indirekt), relevanz: 0.5 };
  const merged = mergeHit(a, b);
  assert.deepEqual(passagen(merged), [a.passage, b.passage]);
  assert.equal(validiereKfw(merged, urteil(indirekt))?.bewertung, "ki");
  assert.equal(belegVerifiziert(merged, `${a.passage} ${b.passage}`), false);
});

test("Erfundene Zitate, falsche Direktzuordnung und unzulässige Kategorien werden verworfen", () => {
  const h = hit(indirekt);
  assert.equal(validiereKfw(h, urteil("Die KfW erhält nächstes Jahr zusätzliche Mittel für neue Projekte.")), null);
  assert.equal(validiereKfw(h, urteil(indirekt, "direkt")), null);
  assert.equal(validiereKfw(h, urteil(null)), null);
  assert.equal(validiereKfw(h, { ...urteil(indirekt), stufe: "sicher" }), null);
  assert.equal(validiereKfw(h, { ...urteil(indirekt), themen: ["Erfundener Bereich"] }), null);
  assert.equal(validiereKfw(h, urteil(null, "keine"))?.stufe, "keine");
});

test("KfW-Bonus hebt relevante Nachbartreffer an, ohne den Suchrang zu verdrängen", () => {
  const hits = Array.from({ length: 50 }, (_, i) => hit("Allgemeiner Text.", String(i)));
  hits[1].kfwRelevanz = kfwHeuristik(hit(indirekt));
  hits[49].kfwRelevanz = kfwHeuristik(hit(indirekt));
  const sorted = sortiereKfw(hits);
  assert.equal(sorted[0].id, "1");
  assert(sorted.findIndex((h) => h.id === "49") > 20);
});

test("Index-Suche findet ungetaggte indirekte Treffer, mehrere Passagen und respektiert Datum/BMZ", async () => {
  const saved = { ...env };
  mkdirSync("/tmp/opencode", { recursive: true });
  const root = mkdtempSync("/tmp/opencode/kfw-search-");
  try {
    Object.assign(env, { dataDir: root, apiKey: undefined, endpoint: undefined, chatDeployment: undefined, embeddingDeployment: undefined });
    mkdirSync(path.join(root, "index"));
    mkdirSync(path.join(root, "kleine_anfragen"));
    const docs = [
      { id: "1", datum: "2026-06-01", bmz: true },
      { id: "2", datum: "2024-06-01", bmz: true },
      { id: "3", datum: "2026-06-01", bmz: false },
    ].map((d) => ({ ...d, dokumentnummer: `21/${d.id}`, drucksachetyp: "Antwort", vorgangstyp: "Kleine Anfrage", titel: "Finanzielle Zusammenarbeit" }));
    writeFileSync(path.join(root, "kleine_anfragen/metadaten.jsonl"), docs.map((d) => JSON.stringify(d)).join("\n"));
    const chunks = docs.flatMap((d) => [
      { doc: d.id, ord: 0, content: indirekt },
      { doc: d.id, ord: 1, content: "Die Finanzielle Zusammenarbeit umfasst Zuschüsse und Darlehen für Partnerländer." },
    ]);
    writeFileSync(path.join(root, "index/chunks.jsonl"), chunks.map((c) => JSON.stringify(c)).join("\n"));
    writeFileSync(path.join(root, "index/manifest.json"), JSON.stringify({ docs: docs.map((d) => d.id), chunks: chunks.length, dim: 2 }));
    writeFileSync(path.join(root, "index/vectors.f32"), Buffer.from(new Float32Array(chunks.length * 2).buffer));
    const filter = { tags: ["kfw", "bmz"], von: "2026-01-01", typ: "Kleine Anfrage" };
    assert.deepEqual(await searchAntworten("Finanzielle Zusammenarbeit", filter), []);
    const hits = await searchMitKfw("Finanzielle Zusammenarbeit", { ...filter, kfwRelevanz: true });
    assert.deepEqual(hits.map((h) => h.id), ["1"]);
    assert.equal(hits[0].passagen?.length, 2);
    assert.equal(hits[0].kfwRelevanz?.stufe, "indirekt");
    assert.equal(hits[0].kfwRelevanz?.bewertung, "heuristik");
    assert.equal((await bewerteKfw([hit(indirekt)], "Haushalt"))[0].kfwRelevanz?.bewertung, "heuristik");
  } finally {
    Object.assign(env, saved);
    (globalThis as { __store?: unknown }).__store = undefined;
    rmSync(root, { recursive: true, force: true });
  }
});
