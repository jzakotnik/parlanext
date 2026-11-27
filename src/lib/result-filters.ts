import { kfwHeuristik, passagen } from "./kfw-profile";
import type { Hit, KfwRelevanz } from "./types";

export type ErgebnisFilter = {
  kfw: KfwRelevanz["stufe"][];
  themen: string[];
  von: string;
  bis: string;
  sortierung: "empfohlen" | "neueste" | "aelteste" | "kfw" | "aehnlichkeit";
};
export const LEERE_FILTER: ErgebnisFilter = { kfw: [], themen: [], von: "", bis: "", sortierung: "empfohlen" };
export const kfwStufe = (hit: Hit) => (hit.kfwRelevanz ?? kfwHeuristik(hit)).stufe;
export const inhaltsthemen = (hit: Hit) => [...new Set([
  ...(hit.kfwRelevanz?.themen ?? []),
  ...passagen(hit).flatMap((p) => kfwHeuristik({ ...hit, passage: p, passagen: [] }).themen),
])];
export const filterAnzahl = (f: ErgebnisFilter) => f.kfw.length + f.themen.length + Number(!!f.von || !!f.bis);
export const datumUngueltig = (f: ErgebnisFilter) => !!(f.von && f.bis && f.von > f.bis);

/** Innerhalb einer Facette ODER, zwischen Facetten UND. Sortiert eine Kopie. */
export function filterErgebnisse(hits: Hit[], f: ErgebnisFilter): Hit[] {
  if (datumUngueltig(f)) return [];
  const result = hits.filter((h) =>
    (!f.kfw.length || f.kfw.includes(kfwStufe(h))) &&
    (!f.themen.length || inhaltsthemen(h).some((t) => f.themen.includes(t))) &&
    (!f.von || (!!h.datum && h.datum >= f.von)) &&
    (!f.bis || (!!h.datum && h.datum <= f.bis)));
  const rang = { direkt: 3, indirekt: 2, thematisch: 1, keine: 0 };
  return result.sort((a, b) => {
    if (f.sortierung === "kfw") return rang[kfwStufe(b)] - rang[kfwStufe(a)];
    if (f.sortierung === "aehnlichkeit") return b.relevanz - a.relevanz;
    if (f.sortierung === "neueste" || f.sortierung === "aelteste") {
      if (!a.datum) return b.datum ? 1 : 0;
      if (!b.datum) return -1;
      return f.sortierung === "neueste" ? b.datum.localeCompare(a.datum) : a.datum.localeCompare(b.datum);
    }
    return 0;
  });
}
