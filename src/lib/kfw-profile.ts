import profil from "../../config/kfw-profil.json";
import type { Filter, Hit, KfwRelevanz } from "./types";

export { profil };
export const KFW_LABEL: Record<KfwRelevanz["stufe"], string> = {
  direkt: "Direkter KfW-Bezug", indirekt: "Indirekter KfW-Bezug",
  thematisch: "Thematische Nähe", keine: "Kein KfW-Bezug belegt",
};
export const direkt = (text: string) => /(?<![\p{L}\p{N}])KfW(?![\p{L}\p{N}])|Kreditanstalt für Wiederaufbau/iu.test(text);
const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const enthaelt = (text: string, begriffe: string[]) => begriffe.some((b) =>
  new RegExp(b.length <= 3 ? `(?<![\\p{L}\\p{N}])${esc(b)}(?![\\p{L}\\p{N}])` : esc(b), "iu").test(text));

/** Nur der alte KfW-Wortfilter wird im erweiterten Modus aufgehoben. */
export const kandidatenFilter = (f: Filter): Filter => f.kfwRelevanz
  ? { ...f, tags: f.tags?.filter((t) => t !== "kfw") } : f;

export const passagen = (h: Hit) => [...new Set([h.passage, ...(h.passagen ?? [])])].filter(Boolean).slice(0, 3);

export function mergeHit(a: Hit, b: Hit): Hit {
  const best = b.relevanz > a.relevanz ? b : a;
  const other = best === a ? b : a;
  return { ...best, passagen: [...new Set([...passagen(best), ...passagen(other)])].slice(0, 3) };
}

/** Ergänzungen bewahren das Suchthema; ohne Suchtext wird das Fachprofil durchsucht. */
export function kfwSuchvarianten(query: string): string[] {
  const ohneName = query.replace(/(?<![\p{L}\p{N}])KfW(?![\p{L}\p{N}])(?:[- ]Entwicklungsbank)?|Kreditanstalt für Wiederaufbau/giu, "").replace(/\s+/g, " ").trim();
  if (!ohneName) return profil.themen.map((t) => t.suche);
  const themen = profil.themen.filter((t) => enthaelt(query, t.begriffe));
  return [...new Set([
    ...(ohneName !== query.trim() ? [ohneName] : []),
    `${ohneName} Finanzielle Zusammenarbeit`,
    ...themen.slice(0, 2).map((t) => `${ohneName} ${t.suche}`),
  ])].slice(0, 3);
}

/** Lokaler Hinweis, keine KI-Aussage über tatsächliche Betroffenheit. */
export function kfwHeuristik(hit: Hit): KfwRelevanz {
  const texte = passagen(hit);
  const direktePassage = texte.find(direkt);
  const relevantePassage = texte.find((p) => enthaelt(p, profil.kontext) &&
    enthaelt(p, profil.veraenderungen) && profil.themen.some((t) => enthaelt(p, t.begriffe)));
  const basis = direktePassage ?? relevantePassage ?? texte.find((p) => profil.themen.some((t) => enthaelt(p, t.begriffe)));
  const themen = profil.themen.filter((t) => basis && enthaelt(basis, t.begriffe));
  const stufe = direktePassage ? "direkt" : relevantePassage ? "indirekt" : basis ? "thematisch" : "keine";
  return {
    stufe, themen: themen.map((t) => t.label), bewertung: "heuristik",
    begruendung: direktePassage ? "KfW wird in einer gefundenen Passage ausdrücklich erwähnt; eine konkrete Auswirkung ist damit noch nicht belegt."
      : relevantePassage ? `Regelbasierter Hinweis aus EZ-Kontext, Fachthema und Veränderungssignal. ${themen.map((t) => t.wirkung).join(" ")} Eine konkrete Betroffenheit der KfW ist nicht belegt.`
      : basis ? "Verwandtes Fachthema; ein konkreter Wirkungszusammenhang zur KfW ist nicht belegt."
      : "In den ausgewerteten Passagen wurde kein KfW-Bezug erkannt.",
    // Ganze Passage als überprüfbare Grundlage; kein abgeschnittener Scheinbeleg.
    zitat: basis ?? null,
  };
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
/** Zitate dürfen nicht über die Grenze zweier Passagen hinweg zusammengesetzt sein. */
export function belegVerifiziert(hit: Hit, zitat: string): boolean {
  const q = norm(zitat);
  return q.length >= 30 && passagen(hit).some((p) => norm(p).includes(q));
}

/** Begrenzter Bonus: Suchrang bleibt wichtig; Relevanz ist keine Wahrscheinlichkeit. */
export function sortiereKfw(hits: Hit[]): Hit[] {
  const bonus = { direkt: 0.12, indirekt: 0.12, thematisch: 0.03, keine: 0 };
  return hits.map((hit, index) => ({
    hit, index, score: 1 / (1 + index / 20) + (hit.kfwRelevanz ? bonus[hit.kfwRelevanz.stufe] : 0),
  })).sort((a, b) => b.score - a.score || a.index - b.index).map(({ hit }) => hit);
}
