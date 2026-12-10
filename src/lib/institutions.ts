export const INSTITUTIONEN = [
  { id: "kfw", label: "KfW" },
  { id: "ipex", label: "IPEX" },
  { id: "entwicklungsbank", label: "KfW Entwicklungsbank" },
  { id: "deg", label: "DEG" },
] as const;
export type Institution = typeof INSTITUTIONEN[number]["id"];

const muster: Record<Institution, RegExp> = {
  kfw: /(?<![\p{L}\p{N}])KfW(?![\p{L}\p{N}])|Kreditanstalt\s+für\s+Wiederaufbau/iu,
  ipex: /(?<![\p{L}\p{N}])IPEX(?![\p{L}\p{N}])/iu,
  entwicklungsbank: /(?<![\p{L}\p{N}])KfW[\s\-\u2010-\u2015]*Entwicklungsbank(?![\p{L}\p{N}])/iu,
  deg: /(?<![\p{L}\p{N}])DEG(?![\p{L}\p{N}])|Deutsche\s+Investitions[\s\-\u2010-\u2015]*und\s+Entwicklungsgesellschaft/iu,
};

/** Ausdrückliche Nennungen, keine Ableitung allein aus verwandten Fachthemen. */
export function erkenneInstitutionen(text: string): Institution[] {
  return INSTITUTIONEN.filter(({ id }) => muster[id].test(text)).map(({ id }) => id);
}

export function passtInstitution(institutionen: Institution[] | undefined, auswahl: Institution[] | undefined) {
  return !auswahl?.length || auswahl.some((id) => institutionen?.includes(id));
}
