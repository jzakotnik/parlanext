"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Filter, Hit } from "@/lib/types";
import { tokens } from "@/lib/tokens";
import { HitCard, KfwToggle } from "./ui";
import ResultFilters from "./ResultFilters";
import { filterErgebnisse, LEERE_FILTER, type ErgebnisFilter } from "@/lib/result-filters";

export default function SearchBrowser() {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>({ kfwRelevanz: true });
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(20);
  const [MAX, setMax] = useState(100);
  const [resultFilter, setResultFilter] = useState<ErgebnisFilter>({ ...LEERE_FILTER });
  const [resultQuery, setResultQuery] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const request = useRef(0);

  async function go(query = q, f = filter) {
    const current = ++request.current;
    setLimit(20);
    setBusy(true); setErr(null);
    try {
      // Ein Kandidatenpool bis zum serverseitigen Limit; Filterwechsel benötigen keine neuen KI-Aufrufe.
      const r = await fetch("/api/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, filter: f, limit: 1000 }) });
      const j = await r.json();
      if (!r.ok) throw new Error("Die Suche ist fehlgeschlagen. Bitte erneut versuchen.");
      if (current !== request.current) return;
      setHits(j.hits ?? []);
      setResultQuery(query);
      if (j.max) setMax(j.max);
    } catch (e) {
      if (current === request.current) setErr((e as Error).message);
    } finally { if (current === request.current) setBusy(false); }
  }
  useEffect(() => { go("", { kfwRelevanz: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const upd = (p: Filter) => { const n = { ...filter, ...p }; setFilter(n); go(q, n); };
  const visible = useMemo(() => filterErgebnisse(hits ?? [], resultFilter), [hits, resultFilter]);

  return (
    <>
      <section className="hero">
        <h1>Antworten der Bundesregierung durchsuchen</h1>
        <p>Semantische und Volltextsuche über alle erfassten Antworten auf Kleine und Große Anfragen.</p>
      </section>
      <form className="card search-big" onSubmit={(e) => { e.preventDefault(); go(); }} role="search">
        <label className="sr" htmlFor="q">Suchbegriff</label>
        <input id="q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="z. B. Wasserversorgung Sahel, Mikrofinanz, Klimafinanzierung …" />
        <button className="btn primary" disabled={busy}>{busy ? "Suche …" : "Suchen"}</button>
      </form>
      <div className="filters">
        <KfwToggle value={!!filter.kfwRelevanz} onChange={(kfwRelevanz) => upd({ kfwRelevanz })} disabled={busy} />
        <select className="input" aria-label="Vorgangstyp" value={filter.typ ?? ""} onChange={(e) => upd({ typ: e.target.value || undefined })}>
          <option value="">Alle Vorgangstypen</option><option>Kleine Anfrage</option><option>Große Anfrage</option>
        </select>
      </div>
      {filter.kfwRelevanz && <p className="search-hint">Fokus: KfW Entwicklungsbank. Breite Suche mit Fachprofil, danach Gewichtung nach KfW-Bezug. Ohne Suchtext werden die Themen des Profils durchsucht.</p>}
      {err && <div className="banner" role="alert">{err}</div>}
      <ResultFilters hits={hits ?? []} value={resultFilter} busy={busy} onChange={(f) => { setResultFilter(f); setLimit(20); }} />
      {hits && hits.length >= MAX && <p className="search-hint">Die Suche liefert maximal {MAX} Fundstellen. Präzisere Suchbegriffe grenzen den Kandidatenpool weiter ein.</p>}
      <div className="list" style={{ marginTop: 24 }} aria-live="polite">
        {busy && <div className="skeleton" />}
        {visible.slice(0, limit).map((h) => <HitCard key={h.id} hit={h} terms={tokens(resultQuery)} />)}
        {visible.length > 0 && (
          <div className="row" style={{ justifyContent: "space-between", margin: "0 4px" }}>
            <span style={{ color: "var(--ink-2)", fontSize: 14 }}>{Math.min(limit, visible.length)} von {visible.length} passenden Fundstellen angezeigt</span>
            {visible.length > limit && <button className="btn" onClick={() => setLimit((n) => n + 20)}>Weitere {Math.min(20, visible.length - limit)} anzeigen</button>}
          </div>
        )}
        {hits && visible.length === 0 && !busy && <div className="card empty">
          <h3>Keine passenden Fundstellen</h3>
          <p>{hits.length ? "Die gewählte Filterkombination passt zu keiner geladenen Fundstelle." : "Versuchen Sie andere Suchbegriffe."}</p>
          {hits.length > 0 && <button className="btn" onClick={() => setResultFilter({ ...LEERE_FILTER })}>Ergebnisfilter zurücksetzen</button>}
        </div>}
      </div>
    </>
  );
}
