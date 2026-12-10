import assert from "node:assert/strict";
import { test } from "node:test";
import { emailFundstellen, erstelleEmailEntwurf } from "../src/lib/email-draft";
import type { FrageResult, Hit } from "../src/lib/types";

const origin = "https://parlanext.example";
const hit = (id: string, relevanz = 0.8, extra: Partial<Hit> = {}): Hit => ({
  id, relevanz, titel: `Antwort zu ${id}`, dokumentnummer: `21/${id}`, datum: "2026-06-01",
  vorgangstyp: "Kleine Anfrage", tags: [], passage: "Eine gefundene Passage.",
  pdf_url: `/api/pdf/${encodeURIComponent(id)}`, ...extra,
});
const frage = (id: string, treffer: Hit[], belegId?: string): FrageResult => ({
  id, text: `Welche Vorhaben betreffen ${id}?`, entitaeten: [], varianten: [],
  status: belegId ? "teilweise" : "nichts", begruendung: "", bewertung: "ki",
  beleg: belegId ? { hitId: belegId, zitat: "Eine gefundene Passage." } : null,
  treffer, protokoll: [],
});

test("Ohne Auswahl werden relevante Treffer aus allen Teilfragen übernommen und doppelte Dokumente zusammengeführt", () => {
  const fragen = [
    frage("f1", [hit("100"), hit("101", 0.55), hit("102", 0.54)]),
    frage("f2", [hit("100"), hit("103")]),
    frage("f3", []),
  ];
  const sources = emailFundstellen(fragen, {});
  assert.deepEqual(sources.map((s) => s.hit.id), ["100", "101", "103"]);
  assert.deepEqual(sources[0].teilfragen, [1, 2]);
  const draft = erstelleEmailEntwurf(fragen, {}, origin);
  assert.equal(draft.anzahlFundstellen, 3);
  assert.equal(draft.text.match(/Drucksache 21\/100/g)?.length, 1);
  assert(draft.text.includes("Zu Teilfragen: 1, 2"));
  assert(draft.text.includes("3. Welche Vorhaben betreffen f3?"));
  assert(!draft.text.includes("Drucksache 21/102"));
});

test("Manuelle Auswahl hat Vorrang; der Beleg bleibt auch unter der Ähnlichkeitsschwelle erhalten", () => {
  const fragen = [
    frage("f1", [hit("beleg", 0.1), hit("manuell", 0.2), hit("andere", 0.9)], "beleg"),
    frage("f2", [hit("automatisch", 0.8)]),
  ];
  assert.deepEqual(emailFundstellen(fragen, { f1: ["manuell"] }).map((s) => s.hit.id),
    ["beleg", "manuell", "automatisch"]);
  assert.deepEqual(emailFundstellen([fragen[1]], { f2: ["veraltete-id"] }).map((s) => s.hit.id), ["automatisch"]);
  assert.equal(emailFundstellen([fragen[1]], {}, 0.9).length, 0);
});

test("E-Mail enthält vollständige Links, korrekt kodierte IDs und vorhandene externe PDF-Links", () => {
  const draft = erstelleEmailEntwurf([frage("f1", [
    hit("a/b &c"),
    hit("external", 0.9, { pdf_url: "https://dserver.bundestag.de/btd/21/001/2100100.pdf" }),
    hit("no-pdf", 0.9, { pdf_url: null, datum: null }),
    hit("invalid", 0.9, { pdf_url: "javascript:alert(1)", datum: "ungültig" }),
  ])], {}, origin);
  assert(draft.text.includes("Volltext: https://parlanext.example/antwort/a%2Fb%20%26c"));
  assert(draft.text.includes("PDF: https://parlanext.example/api/pdf/a%2Fb%20%26c"));
  assert(draft.text.includes("PDF: https://dserver.bundestag.de/btd/21/001/2100100.pdf"));
  assert(draft.text.includes("01. Juni 2026"));
  assert(draft.text.includes("Datum unbekannt"));
  assert(!draft.text.includes("javascript:"));
  assert(!draft.text.includes("Invalid Date"));
  assert(!draft.text.includes("PDF: null"));
});

test("Das Zulieferungstemplate enthält alle Platzhalter, sieben Hinweise und fünf Vorgaben", () => {
  const { text } = erstelleEmailEntwurf([frage("f1", [hit("100")])], {}, origin);
  for (const required of [
    "Liebe/r XY,",
    "wir haben vom BMZ untenstehende Bitte um Zulieferung zu einer parlamentarischen Anfrage erhalten.",
    "Die Frist ist XXX.",
    "[Optional bei mehreren zuliefernden Teams]",
    "Analog zur Federführung im BMZ empfehlen wir, dass die Federführung bei xy liegt.",
    "Einschränkungen (Anonymisierung, Geheimhaltung, vertrauliche Übermittlungen, etc.) sind mit BR abzustimmen.",
    "Auslegung der Fragen bitte immer gemeinsam mit BMZ vornehmen.",
    "Bitte nur zuliefern, was explizit gefragt wurde.",
    "BMZ-Transparenzportal, OECD, EU, KfW-Webseite, Projektwebseiten",
    "Im SharePoint sind alle bisherigen parlamentarischen Anfragen eingetragen.",
    "Bei Bedarf sind zentrale Bereiche (BRb1, COa...) einzubinden.",
    "parlamentarischeanfragenfz@kfw.de",
    "Rechtlicher Disclaimer anpassen",
    "ParlamentarischeAnfragenFZ@kfw.de & ParlamentarischeAnfragen@kfw.de",
    "E-Mail-Betreff nicht verändern",
    "KfW-interne Korrespondenz aus dem E-Mail-Verlauf löschen",
    "mindestens vertraulich, bei besonders sensiblen Informationen streng vertraulich",
    "Im Wissensmanagement finden sich weitere wichtige aktuelle Hinweise",
    "Mit freundlichen Grüßen\n\n[Name]\n\nPostfachteam Parlamentarische Anfragen\nLPa1 | Strategische Geschäftsentwicklung",
  ]) assert(text.includes(required), required);
  const hinweise = text.split("7 Hinweise für die Bearbeitung\n\n")[1].split("5 Vorgaben für die Zulieferung ans Ministerium")[0];
  const vorgaben = text.split("5 Vorgaben für die Zulieferung ans Ministerium\n\n")[1].split("Im Wissensmanagement")[0];
  assert.equal(hinweise.match(/^• /gm)?.length, 7);
  assert.equal(vorgaben.match(/^• /gm)?.length, 5);
});

test("Fehlende Fundstellen bleiben erkennbar; Demo-Treffer werden als fiktiv gekennzeichnet", () => {
  const empty = erstelleEmailEntwurf([frage("f1", [hit("irrelevant", 0.1)])], {}, origin);
  assert.equal(empty.anzahlFundstellen, 0);
  assert(empty.text.includes("keine relevanten Fundstellen"));
  assert(!empty.text.includes("Drucksache"));
  const demo = erstelleEmailEntwurf([frage("f1", [hit("demo", 0.8, { demo: true })])], {}, origin);
  assert(demo.text.includes("Demo-Daten: fiktive Fundstelle."));
});
