import fs from "node:fs";
import { embed } from "./azure";
import { hasIndex } from "./env";
import { DEMO_DOCS } from "./demo-data";
import { loadDocuments, loadStore, textPath, type Doc } from "./store";
import { erkenneInstitutionen, passtInstitution, type Institution } from "./institutions";
import { tagRefs } from "./tags";
import { kandidatenFilter, kfwSuchvarianten, mergeHit } from "./kfw-profile";
import { bewerteKfw } from "./kfw";
import { tokens } from "./tokens";
import type { Filter, Hit } from "./types";

export { tokens };

const stem = (t: string) => t.slice(0, Math.max(5, t.length - 3));

/** Bester Absatz (Frage/Antwort-Paar) eines Textes zu einer Anfrage. */
export function bestPassage(text: string, q: string, max = 700) {
  const qs = tokens(q).map(stem);
  const paras = text.split(/\n(?=\s*\d+\.\s)/).filter(Boolean);
  let best = paras[0] ?? text;
  let bs = -1;
  for (const p of paras) {
    const low = p.toLowerCase();
    const s = qs.filter((t) => low.includes(t)).length;
    if (s > bs) {
      bs = s;
      best = p;
    }
  }
  return best.length > max ? best.slice(0, max) + " …" : best;
}

const passes = (d: { tags: string[]; vorgangstyp: string | null; datum: string | null; institutionen?: Institution[] }, f: Filter) =>
  (!f.tags?.length || f.tags.every((t) => d.tags.includes(t))) && (!f.typ || d.vorgangstyp === f.typ) &&
  (!f.von || (d.datum ?? "") >= f.von) && (!f.bis || (d.datum ?? "9999") <= f.bis) &&
  passtInstitution(d.institutionen, f.institutionen);

function institutionen(d: Doc) {
  // Einmal pro Dokument und Katalogversion; unabhängig von der angezeigten Passage.
  return d.institutionen ??= erkenneInstitutionen([d.titel, ...d.deskriptoren, readText(d.id)].join("\n"));
}

function documentHit(d: Doc, passage: string, relevanz: number): Hit {
  return {
    id: d.id, dokumentnummer: d.dokumentnummer, datum: d.datum, titel: d.titel, vorgangstyp: d.vorgangstyp,
    tags: tagRefs(d.tags), pdf_url: `/api/pdf/${encodeURIComponent(d.id)}`, passage, relevanz,
    institutionen: institutionen(d),
  };
}

/** Neueste Antworten, vollständig vor dem Seitenlimit gefiltert; keine KI-Aufrufe. */
export function browseAntworten(f: Filter = {}, limit = 100, offset = 0): { hits: Hit[]; total: number } {
  const store = loadDocuments();
  if (!store) {
    const docs = DEMO_DOCS.map((d) => ({ ...d, institutionen: erkenneInstitutionen(`${d.titel}\n${d.text}`) }))
      .filter((d) => passes(d, f)).sort((a, b) => b.datum.localeCompare(a.datum));
    return {
      hits: docs.slice(offset, offset + limit).map((d) => ({
        id: d.id, dokumentnummer: d.dokumentnummer, datum: d.datum, titel: d.titel, vorgangstyp: d.vorgangstyp,
        tags: tagRefs(d.tags), pdf_url: null, passage: d.text.slice(0, 600), relevanz: 0, demo: true, institutionen: d.institutionen,
      })),
      total: docs.length,
    };
  }
  const docs = [...store.docs.values()];
  if (f.institutionen?.length) docs.forEach(institutionen);
  const filtered = docs.filter((d) => passes(d, f)).sort((a, b) =>
    (b.datum ?? "").localeCompare(a.datum ?? "") || a.id.localeCompare(b.id));
  return {
    hits: filtered.slice(offset, offset + limit).map((d) => documentHit(d, readText(d.id).slice(0, 600), 0)),
    total: filtered.length,
  };
}

// ---------------------------------------------------------------- Demo-Modus
function demoSearch(query: string, f: Filter, limit: number): Hit[] {
  const qs = tokens(query).map(stem);
  return DEMO_DOCS.map((d) => ({ ...d, institutionen: erkenneInstitutionen(`${d.titel}\n${d.text}`) })).filter((d) => passes(d, f))
    .map((d) => {
      const hay = (d.titel + " " + d.deskriptoren.join(" ") + " " + d.text).toLowerCase();
      const hit = qs.filter((t) => hay.includes(t)).length;
      return { d, relevanz: qs.length ? Math.min(0.95, (hit / qs.length) * 0.9) : 0.5 };
    })
    .filter((x) => !qs.length || x.relevanz > 0)
    .sort((a, b) => b.relevanz - a.relevanz || b.d.datum.localeCompare(a.d.datum))
    .slice(0, limit)
    .map(({ d, relevanz }) => ({
      id: d.id, dokumentnummer: d.dokumentnummer, datum: d.datum, titel: d.titel, vorgangstyp: d.vorgangstyp,
      tags: tagRefs(d.tags), pdf_url: null, passage: bestPassage(d.text, query), relevanz, demo: true, institutionen: d.institutionen,
    }));
}

// -------------------------------------------------------------- Hybrid-Suche
// Vektoren (Azure-Embeddings) + Stichwortsuche, per Reciprocal Rank Fusion – im Speicher, ohne Datenbank.
export async function searchAntworten(query: string, f: Filter = {}, limit = 10): Promise<Hit[]> {
  f = kandidatenFilter(f);
  if (!query.trim()) return browseAntworten(f, limit).hits;
  const store = hasIndex() ? loadStore() : null;
  if (!store) return demoSearch(query, f, limit);
  if (f.institutionen?.length) store.docs.forEach(institutionen);

  const toHit = (docId: string, passage: string, relevanz: number): Hit => {
    const d = store.docs.get(docId)!;
    return documentHit(d, passage, relevanz);
  };

  const { chunks, vectors, dim, docs } = store;
  const ok = chunks.map((c) => docs.has(c.doc) && passes(docs.get(c.doc)!, f));

  // 1) Vektor: Kosinus (text-embedding-3 liefert normierte Vektoren)
  const qv = (await embed([query]))?.[0];
  const sim = new Float32Array(chunks.length).fill(-1);
  if (qv) {
    for (let i = 0; i < chunks.length; i++) {
      if (!ok[i]) continue;
      let s = 0;
      const o = i * dim;
      for (let k = 0; k < dim; k++) s += vectors[o + k] * qv[k];
      sim[i] = s;
    }
  }

  // 2) Stichwort: IDF-gewichtete Präfix-Treffer (grober Ersatz für Stemming/Dekomposition)
  const terms = [...new Set(tokens(query).map(stem))];
  // Kleingeschriebene Texte einmal pro geladenem Index vorhalten (nicht je Suchanfrage neu erzeugen: spart Speicher und Zeit)
  const lows = (store.lows ??= chunks.map((c) => c.content.toLowerCase()));
  const idf = terms.map((t) => {
    let n = 0;
    for (let i = 0; i < lows.length; i++) if (ok[i] && lows[i].includes(t)) n++;
    return Math.log(1 + chunks.length / (1 + n));
  });
  const kw = new Float32Array(chunks.length);
  for (let i = 0; i < chunks.length; i++) {
    if (!ok[i]) continue;
    terms.forEach((t, j) => { if (lows[i].includes(t)) kw[i] += idf[j]; });
  }

  const depth = Math.max(300, limit * 30); // Kandidaten-Chunks je Liste: Dokumente haben ~30 Chunks, mehrere Treffer je Dokument fallen beim Zusammenfassen weg
  const rank = (score: ArrayLike<number>, min: number) =>
    [...chunks.keys()].filter((i) => ok[i] && score[i] > min).sort((a, b) => score[b] - score[a]).slice(0, depth);
  const fused = new Map<number, number>();
  for (const list of [rank(sim, -0.5), rank(kw, 0)]) list.forEach((i, r) => fused.set(i, (fused.get(i) ?? 0) + 1 / (60 + r)));

  const kwMax = idf.reduce((a, b) => a + b, 0) || 1;
  const seen = new Map<string, Hit>();
  const hits: Hit[] = [];
  for (const [i] of [...fused].sort((a, b) => b[1] - a[1])) {
    const c = chunks[i];
    const previous = seen.get(c.doc);
    if (previous) {
      if (previous.passagen!.length < 3 && !previous.passagen!.includes(c.content)) previous.passagen!.push(c.content);
      continue;
    }
    if (hits.length >= limit) continue;
    const relevanz = qv ? Math.max(0, sim[i]) : Math.min(0.95, kw[i] / kwMax);
    const hit = { ...toHit(c.doc, c.content, relevanz), passagen: [c.content] };
    seen.set(c.doc, hit);
    hits.push(hit);
  }
  return hits;
}

/** Breitere Suche und anschließende Relevanzbewertung für den Suchbrowser. */
export async function searchMitKfw(query: string, f: Filter = {}, limit = 20): Promise<Hit[]> {
  if (!query.trim()) return browseAntworten(f, limit).hits;
  if (!f.kfwRelevanz) return searchAntworten(query, f, limit);
  const queries = [...new Set([query, ...kfwSuchvarianten(query)].filter((q) => q.trim()))];
  const pool = new Map<string, Hit>();
  const scores = new Map<string, number>();
  // Begrenzte Zahl von Aufrufen; keine KI-Bewertung je Variante.
  for (const q of queries) {
    const hits = await searchAntworten(q, f, Math.max(60, limit));
    hits.forEach((h, rank) => {
      const old = pool.get(h.id);
      pool.set(h.id, old ? mergeHit(old, h) : h);
      scores.set(h.id, (scores.get(h.id) ?? 0) + 1 / (60 + rank));
    });
  }
  const hits = [...pool.values()].sort((a, b) => scores.get(b.id)! - scores.get(a.id)!);
  return (await bewerteKfw(hits, query)).slice(0, limit);
}

function readText(id: string) {
  try { return fs.readFileSync(textPath(id), "utf8"); } catch { return ""; }
}

export async function getAntwort(id: string) {
  const store = hasIndex() ? loadDocuments() : null;
  if (!store) {
    const d = DEMO_DOCS.find((x) => x.id === id);
    return d ? { ...d, tags: tagRefs(d.tags), pdf_url: null as string | null, demo: true } : null;
  }
  const d = store.docs.get(id) ?? [...store.docs.values()].find((x) => x.dokumentnummer === id);
  if (!d) return null;
  return { ...d, tags: tagRefs(d.tags), pdf_url: `/api/pdf/${encodeURIComponent(d.id)}`, text: readText(d.id), demo: false };
}
