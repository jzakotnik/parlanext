import fs from "node:fs";
import path from "node:path";
import { env } from "./env";
import { erkenneInstitutionen, type Institution } from "./institutions";

export const FOLDERS = [
  { dir: "kleine_anfragen", typ: "Kleine Anfrage" },
  { dir: "grosse_anfragen", typ: "Große Anfrage" },
] as const;

/** Welche Drucksachentypen indexiert werden (Standard: nur Antworten der Bundesregierung). */
export const INDEX_TYPEN = (process.env.INDEX_TYPEN ?? "Antwort").split(",").map((t) => t.trim());

export type Doc = {
  id: string;
  dokumentnummer: string;
  datum: string | null;
  titel: string;
  vorgangstyp: string;
  drucksachetyp: string; // "Antwort", "Kleine Anfrage", …
  tags: string[]; // Tag-IDs (siehe config/tags.json)
  deskriptoren: string[];
  sachgebiete: string[];
  quelle_url: string | null; // Original beim Bundestag (aus den Metadaten)
  urheber: string | null;
  folder: string;
  datei: string; // Dateiname der PDF im Ordner
  institutionen?: Institution[];
};

export type Chunk = { doc: string; ord: number; content: string; typ?: string; nr?: string };

type DocumentStore = { docs: Map<string, Doc>; key: string };
type Store = DocumentStore & { chunks: Chunk[]; vectors: Float32Array; dim: number; lows?: string[] };
const g = globalThis as unknown as { __store?: Store; __documents?: DocumentStore };

export const indexDir = () => path.join(env.dataDir, "index");
export const textPath = (id: string) => path.join(indexDir(), "texts", `${safeId(id)}.txt`);
export const safeId = (id: string) => id.replace(/[^a-zA-Z0-9._-]+/g, "_");

function fileKey(files: string[]) {
  return files.map((file) => {
    const stat = fs.existsSync(file) ? fs.statSync(file) : null;
    return `${file}:${stat?.mtimeMs}:${stat?.size}`;
  }).join("|");
}
const institutionSourceKey = () => fileKey([path.join(indexDir(), "manifest.json"),
  ...FOLDERS.map(({ dir }) => path.join(env.dataDir, dir, "metadaten.jsonl"))]);

/** Vorberechnete Nennungen halten auch den ersten Institutionsfilter schnell. */
export function writeInstitutionIndex() {
  const sourceKey = institutionSourceKey();
  const done = new Set<string>(JSON.parse(fs.readFileSync(path.join(indexDir(), "manifest.json"), "utf8")).docs ?? []);
  const institutionen: Record<string, Institution[]> = {};
  for (const d of readMetadata().filter((d) => done.has(d.id))) {
    const file = textPath(d.id);
    const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    institutionen[d.id] = erkenneInstitutionen([d.titel, ...d.deskriptoren, text].join("\n"));
  }
  if (sourceKey !== institutionSourceKey()) throw new Error("Der Dokumentbestand wurde während der Zuordnung geändert. Bitte erneut ausführen.");
  const file = path.join(indexDir(), "institutions.json");
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ version: 1, sourceKey, institutionen }));
  fs.renameSync(temporary, file);
  return institutionen;
}

/** Liest die metadaten.jsonl beider Ordner. Feldnamen sind tolerant (siehe README). */
export function readMetadata(): Doc[] {
  const out: Doc[] = [];
  for (const { dir, typ } of FOLDERS) {
    const f = path.join(env.dataDir, dir, "metadaten.jsonl");
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      const nr = r.dokumentnummer ?? r.drucksache ?? r.id;
      // Dateiname: explizites Feld, sonst Drucksachen-ID (z. B. 281908.pdf), sonst Dokumentnummer (21-5091.pdf)
      const cands = [r.datei, r.file, r.filename, r.pdf, r.pdf_datei, r.id && `${r.id}.pdf`, nr && `${String(nr).replace(/\//g, "-")}.pdf`]
        .filter(Boolean)
        .map((c) => (String(c).toLowerCase().endsWith(".pdf") ? String(c) : `${c}.pdf`))
        .map((c) => path.basename(c));
      const datei = cands.find((c) => fs.existsSync(path.join(env.dataDir, dir, c))) ?? cands[0];
      if (!nr || !datei) continue;
      out.push({
        id: String(r.id ?? nr),
        dokumentnummer: String(nr),
        datum: r.datum ? String(r.datum).slice(0, 10) : null,
        titel: r.titel ?? String(nr),
        vorgangstyp: r.vorgangsbezug?.[0]?.vorgangstyp ?? r.vorgangstyp ?? r.drucksachetyp ?? typ,
        drucksachetyp: r.drucksachetyp ?? "",
        quelle_url: r.fundstelle?.pdf_url ?? r.pdf_url ?? null,
        urheber: r.urheber?.[0]?.titel ?? null,
        tags: [...(r.kfw ? ["kfw"] : []), ...(r.bmz ? ["bmz"] : [])], // Altformat; sonst aus index/tags.json
        deskriptoren: r.deskriptoren ?? [],
        sachgebiete: r.sachgebiete ?? [],
        folder: dir,
        datei,
      });
    }
  }
  return out;
}

/** Leichter Dokumentkatalog für Stöbern und Volltexte, ohne Vektoren und Chunks. */
export function loadDocuments(): DocumentStore | null {
  const manifest = path.join(indexDir(), "manifest.json");
  if (!fs.existsSync(manifest)) return null;
  const files = [manifest, path.join(indexDir(), "tags.json"), path.join(indexDir(), "flags.json"),
    path.join(indexDir(), "institutions.json"), ...FOLDERS.map(({ dir }) => path.join(env.dataDir, dir, "metadaten.jsonl"))];
  const key = fileKey(files);
  if (g.__documents?.key === key) return g.__documents;
  const done = new Set<string>(JSON.parse(fs.readFileSync(manifest, "utf8")).docs ?? []);
  // Tags: vom Ingest bzw. "npm run tags" aus dem Volltext abgeleitet (index/tags.json); Altbestand: flags.json
  const tagsFile = path.join(indexDir(), "tags.json");
  const flagsFile = path.join(indexDir(), "flags.json");
  const tagMap: Record<string, string[]> = fs.existsSync(tagsFile)
    ? JSON.parse(fs.readFileSync(tagsFile, "utf8"))
    : fs.existsSync(flagsFile)
      ? Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(flagsFile, "utf8")) as Record<string, { kfw: boolean; bmz: boolean }>).map(([id, f]) => [id, [...(f.kfw ? ["kfw"] : []), ...(f.bmz ? ["bmz"] : [])]]))
      : {};
  let institutions: Record<string, Institution[]> = {};
  try {
    const cached = JSON.parse(fs.readFileSync(path.join(indexDir(), "institutions.json"), "utf8"));
    if (cached.version === 1 && cached.sourceKey === institutionSourceKey()) institutions = cached.institutionen;
  } catch { /* Ohne aktuellen Cache werden Nennungen bei Bedarf aus dem Volltext ermittelt. */ }
  const docs = new Map(
    readMetadata().filter((d) => done.has(d.id)).map((d) => [d.id, {
      ...d, tags: [...new Set([...d.tags, ...(tagMap[d.id] ?? [])])], institutionen: institutions[d.id],
    }]),
  );
  g.__documents = { docs, key };
  return g.__documents;
}

export function loadStore(): Store | null {
  const documents = loadDocuments();
  if (!documents) return null;
  if (g.__store?.key === documents.key) return g.__store;
  const m = JSON.parse(fs.readFileSync(path.join(indexDir(), "manifest.json"), "utf8")) as { dim: number; chunks: number };
  const chunks = fs
    .readFileSync(path.join(indexDir(), "chunks.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .slice(0, m.chunks)
    .map((l) => JSON.parse(l) as Chunk);
  const buf = fs.readFileSync(path.join(indexDir(), "vectors.f32"));
  // Ohne Kopie als Float32-Sicht auf den Dateipuffer (nur kopieren, falls nicht 4-Byte-ausgerichtet)
  const len = m.chunks * m.dim;
  const vectors = buf.byteOffset % 4 === 0 ? new Float32Array(buf.buffer, buf.byteOffset, len) : new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + len * 4));
  g.__store = { ...documents, chunks, vectors, dim: m.dim };
  return g.__store;
}

export function pdfPath(d: Doc) {
  return path.join(env.dataDir, d.folder, d.datei);
}
