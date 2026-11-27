import assert from "node:assert/strict";
import { test } from "node:test";
import { filterErgebnisse, inhaltsthemen, LEERE_FILTER } from "../src/lib/result-filters";
import type { Hit, KfwRelevanz } from "../src/lib/types";

const hit = (id: string, datum: string | null, stufe: KfwRelevanz["stufe"], themen: string[], relevanz = 0.6): Hit => ({
  id, datum, titel: id, dokumentnummer: `21/${id}`, vorgangstyp: "Kleine Anfrage", tags: [],
  passage: "Die Bundesregierung berichtet.", pdf_url: null, relevanz,
  kfwRelevanz: { stufe, themen, begruendung: "Einordnung", zitat: null, bewertung: "heuristik" },
});
const finanz = "Finanzierungsinstrumente";
const klima = "Klima und Wiederaufbau";
const hits = [
  hit("1", "2026-02-01", "direkt", [finanz], 0.7),
  hit("2", "2026-06-01", "indirekt", [klima], 0.9),
  hit("3", "2025-06-01", "thematisch", [finanz, klima], 0.8),
  hit("4", null, "keine", [], 0.5),
];

test("Ergebnisfilter kombinieren Facetten mit UND und Mehrfachauswahl mit ODER", () => {
  const result = filterErgebnisse(hits, {
    ...LEERE_FILTER, kfw: ["direkt", "indirekt"], themen: [finanz, klima], von: "2026-02-01", bis: "2026-06-01",
  });
  assert.deepEqual(result.map((h) => h.id), ["1", "2"]);
  assert.deepEqual(filterErgebnisse(hits, { ...LEERE_FILTER, kfw: ["direkt"], themen: [klima] }), []);
});

test("Datum ist inklusiv, unbekannte Datumswerte werden bei Zeitfiltern ausgeschlossen", () => {
  assert.deepEqual(filterErgebnisse(hits, { ...LEERE_FILTER, von: "2026-06-01", bis: "2026-06-01" }).map((h) => h.id), ["2"]);
  assert.equal(filterErgebnisse(hits, { ...LEERE_FILTER, von: "2027-01-01", bis: "2026-01-01" }).length, 0);
});

test("Sortierungen erhalten den Kandidatenpool und setzen unbekannte Daten ans Ende", () => {
  const sort = (sortierung: typeof LEERE_FILTER.sortierung) => filterErgebnisse(hits, { ...LEERE_FILTER, sortierung }).map((h) => h.id);
  assert.deepEqual(sort("neueste"), ["2", "1", "3", "4"]);
  assert.deepEqual(sort("aelteste"), ["3", "1", "2", "4"]);
  assert.deepEqual(sort("aehnlichkeit"), ["2", "3", "1", "4"]);
  assert.deepEqual(sort("kfw"), ["1", "2", "3", "4"]);
  assert.deepEqual(hits.map((h) => h.id), ["1", "2", "3", "4"]);
  assert.deepEqual(sort("empfohlen"), ["1", "2", "3", "4"]);
});

test("Themenfilter berücksichtigen auch zusätzliche Passagen und funktionieren ohne KI", () => {
  const h = { ...hits[0], kfwRelevanz: undefined, passagen: ["Neue Vorhaben für Klimafinanzierung und Wiederaufbau werden geprüft."] };
  assert(inhaltsthemen(h).includes(klima));
  assert.equal(filterErgebnisse([h], { ...LEERE_FILTER, themen: [klima] }).length, 1);
});
