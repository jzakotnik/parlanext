"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Filter, Hit } from "@/lib/types";
import { tokens } from "@/lib/tokens";
import { INSTITUTIONEN, passtInstitution } from "@/lib/institutions";
import { HitCard } from "./ui";
import ResultFilters from "./ResultFilters";
import { filterAnzahl, filterErgebnisse, LEERE_FILTER, type ErgebnisFilter } from "@/lib/result-filters";

type Results = { hits: Hit[]; total: number; max: number; query: string; filter: Filter; mode: "browse" | "search" };
const filterKey = (f: Filter) => JSON.stringify([f.typ ?? "", !!f.kfwRelevanz, [...(f.institutionen ?? [])].sort()]);

export default function SearchBrowser() {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>({ institutionen: [], kfwRelevanz: false });
  const [result, setResult] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingQuery, setLoadingQuery] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [limit, setLimit] = useState(20);
  const [resultFilter, setResultFilter] = useState<ErgebnisFilter>({ ...LEERE_FILTER });
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const request = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const lastRequest = useRef<{ query: string; filter: Filter; append: boolean }>({ query: "", filter, append: false });

  async function load(query: string, f: Filter, append = false) {
    controller.current?.abort();
    const current = ++request.current;
    const abort = new AbortController();
    controller.current = abort;
    const previous = append ? result?.hits ?? [] : [];
    const cleanQuery = query.trim();
    lastRequest.current = { query: cleanQuery, filter: f, append };
    setBusy(true); setLoadingQuery(cleanQuery); setSeconds(0); setErr(null); setNotice("");
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; abort.abort(); }, 90000);
    try {
      const response = await fetch("/api/search", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: cleanQuery, filter: f, limit: 1000, offset: previous.length }),
        signal: abort.signal,
      });
      if (!response.ok) throw new Error("Die Antworten konnten nicht geladen werden. Bitte erneut versuchen.");
      const data = await response.json();
      if (current !== request.current) return;
      const hits: Hit[] = data.hits ?? [];
      setResult({
        hits: append ? [...previous, ...hits.filter((h) => !previous.some((old) => old.id === h.id))] : hits,
        total: data.total ?? hits.length, max: data.max ?? 100,
        query: cleanQuery, filter: f, mode: cleanQuery ? "search" : "browse",
      });
      setLimit((n) => append ? n + 20 : 20);
    } catch (e) {
      if (current !== request.current) return;
      if (timedOut) setErr("Die Suche dauert zu lange. Bitte erneut versuchen oder die optionale KI-Fachbewertung ausschalten.");
      else if (!abort.signal.aborted) setErr(e instanceof Error && e.name !== "TypeError" ? e.message : "Keine Verbindung zum Server. Bitte erneut versuchen.");
    } finally {
      clearTimeout(timeout);
      if (current === request.current) setBusy(false);
    }
  }

  useEffect(() => {
    void load("", { institutionen: [], kfwRelevanz: false });
    return () => { ++request.current; controller.current?.abort(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!busy || !loadingQuery) return;
    const timer = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [busy, loadingQuery]);

  function cancel() {
    ++request.current; controller.current?.abort(); setBusy(false);
    setNotice("Suche abgebrochen. Die bisherigen Ergebnisse bleiben verfügbar.");
  }
  function updateFilters(patch: Partial<Filter>) {
    const next = { ...filter, ...patch };
    setFilter(next); setLimit(20); setErr(null);
    if (!result || result.mode === "browse") void load("", next);
    else if (busy) cancel();
  }
  function latest() {
    setQ(""); setResultFilter({ ...LEERE_FILTER });
    void load("", filter);
    searchInput.current?.focus();
  }

  const scopedHits = useMemo(() => (result?.hits ?? []).filter((h) => result?.mode !== "search" ||
    (passtInstitution(h.institutionen, filter.institutionen) && (!filter.typ || h.vorgangstyp === filter.typ))),
  [result, filter.institutionen, filter.typ]);
  const visible = useMemo(() => filterErgebnisse(scopedHits, resultFilter), [scopedHits, resultFilter]);
  const terms = useMemo(() => tokens(result?.query ?? ""), [result?.query]);
  const changed = result?.mode === "search" && filterKey(result.filter) !== filterKey(filter);
  const moreOnServer = result?.mode === "browse" && result.hits.length < result.total;
  const moreVisible = visible.length > limit;
  const selected = filter.institutionen ?? [];
  const extraFilters = filterAnzahl(resultFilter);

  return (
    <>
      <section className="hero">
        <h1>Antworten durchsuchen</h1>
        <p>Neueste parlamentarische Antworten entdecken oder gezielt nach einem Thema suchen.</p>
      </section>

      <section className="card browse-controls" aria-label="Suche und Institutionen">
        <form onSubmit={(e) => { e.preventDefault(); void load(q, filter); }} role="search">
          <label className="browse-label" htmlFor="q">Welches Thema interessiert Sie?</label>
          <div className="browse-input-row">
            <input ref={searchInput} id="q" value={q} maxLength={500} onChange={(e) => setQ(e.target.value)}
              placeholder="z. B. Wasserversorgung, Klimafinanzierung …" autoComplete="off" />
            {q && <button type="button" className="btn ghost" aria-label="Suchbegriff löschen und neueste Antworten anzeigen" onClick={latest}>×</button>}
            <button className="btn primary" disabled={busy && !!loadingQuery}>{busy && loadingQuery ? "Suche läuft …" : "Suchen"}</button>
          </div>
        </form>

        <fieldset className="institution-filter">
          <legend>Institutionen <span>Mehrfachauswahl möglich</span></legend>
          <div className="institution-options">
            <button type="button" aria-pressed={!selected.length} onClick={() => updateFilters({ institutionen: [] })}>Alle Institutionen</button>
            {INSTITUTIONEN.map(({ id, label }) => <button key={id} type="button" aria-pressed={selected.includes(id)}
              onClick={() => updateFilters({ institutionen: selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id] })}>
              <span aria-hidden>{selected.includes(id) ? "✓" : "+"}</span>{label}
            </button>)}
          </div>
          <p>Nennung im gesamten Dokument. Mehrere ausgewählte Institutionen werden mit „oder“ kombiniert.</p>
        </fieldset>

        <div className="browse-options">
          <label className="browse-type">Anfragetyp
            <select className="input" value={filter.typ ?? ""} onChange={(e) => updateFilters({ typ: e.target.value || undefined })}>
              <option value="">Alle Anfragetypen</option><option>Kleine Anfrage</option><option>Große Anfrage</option>
            </select>
          </label>
          <label className="browse-ai">
            <input type="checkbox" checked={!!filter.kfwRelevanz} onChange={(e) => setFilter({ ...filter, kfwRelevanz: e.target.checked })} />
            <span><b>Zusätzliche KfW-Fachbewertung mit KI</b><small>Fokus Entwicklungsbank · nur mit Suchbegriff · dauert länger</small></span>
          </label>
        </div>
      </section>

      {busy && <div className="browse-progress">
        <span className="browse-spinner" aria-hidden />
        <span role="status">{loadingQuery ? `Suche nach „${loadingQuery}“ läuft. ${result ? "Die bisherigen Ergebnisse bleiben sichtbar." : ""}` : "Antworten werden geladen …"}</span>
        {loadingQuery && <><span className="browse-elapsed" aria-hidden>{seconds} s</span><button type="button" className="btn ghost" onClick={cancel}>Abbrechen</button></>}
      </div>}
      {notice && !busy && <p className="search-hint" role="status">{notice}</p>}
      {err && <div className="banner browse-error" role="alert">
        <span>{err}</span>
        <button type="button" className="btn" onClick={() => { const last = lastRequest.current; void load(last.query, last.filter, last.append); }}>Erneut versuchen</button>
      </div>}
      {changed && !busy && <div className="browse-changed">
        <span>Auswahl geändert: Die geladenen Suchtreffer sind bereits gefiltert. Mit „Suchen“ wird der gesamte Bestand mit dieser Auswahl durchsucht.</span>
        <button className="btn" type="button" onClick={() => { setQ(result.query); void load(result.query, filter); }}>Suche aktualisieren</button>
      </div>}

      {result && <>
        <div className="browse-results-heading">
          <div>
            <h2>{result.mode === "browse" ? "Neueste Antworten" : `Ergebnisse für „${result.query}“`}</h2>
            <p>{result.mode === "browse"
              ? `${result.total.toLocaleString("de-DE")} Antworten im gewählten Bestand${["empfohlen", "neueste"].includes(resultFilter.sortierung) ? " · neueste zuerst" : " · Sortierung der geladenen Antworten"}`
              : `${visible.length} passende von ${result.hits.length} geladenen Suchtreffern`}
              {result.mode === "search" && result.hits.length >= result.max ? ` · maximal ${result.max} pro Suche` : ""}
            </p>
          </div>
          {result.mode === "search" && <button className="btn" type="button" onClick={latest}>Neueste Antworten</button>}
        </div>
        <details className="browse-advanced">
          <summary>Weitere Filter &amp; Sortierung{extraFilters > 0 ? ` · ${extraFilters} aktiv` : ""}<span>für die geladenen Treffer</span></summary>
          <ResultFilters hits={scopedHits} value={resultFilter} busy={busy}
            onChange={(value) => { setResultFilter(value); setLimit(20); }} />
        </details>
      </>}

      <div className="list browse-results" aria-busy={busy}>
        {!result && busy && Array.from({ length: 3 }, (_, i) => <div className="skeleton" key={i} />)}
        {visible.slice(0, limit).map((hit) => <HitCard key={hit.id} hit={hit} terms={terms} />)}
        {result && !visible.length && !busy && <div className="card empty">
          <h3>Keine passenden Antworten</h3>
          <p>{extraFilters ? "Die weiteren Filter passen zu keiner der bisher geladenen Antworten."
            : changed ? "Starten Sie die Suche mit der neuen Auswahl, um weitere Dokumente zu finden."
              : "Versuchen Sie andere Suchbegriffe oder eine breitere Auswahl."}</p>
          {extraFilters > 0 && <button className="btn" onClick={() => setResultFilter({ ...LEERE_FILTER })}>Weitere Filter zurücksetzen</button>}
          {(selected.length > 0 || filter.typ) && <button className="btn" onClick={() => updateFilters({ institutionen: [], typ: undefined })}>Institutionen und Anfragetyp zurücksetzen</button>}
        </div>}
      </div>
      {result && (visible.length > 0 || moreOnServer) && <div className="browse-more">
        <span>{Math.min(limit, visible.length)} von {visible.length} geladenen passenden Antworten angezeigt
          {moreOnServer ? ` · ${result.total.toLocaleString("de-DE")} im gewählten Bestand` : ""}</span>
        {(moreVisible || moreOnServer) && <button className="btn" disabled={busy} onClick={() => {
          if (moreVisible) setLimit((n) => n + 20);
          else void load("", result.filter, true);
        }}>{moreVisible ? `Weitere ${Math.min(20, visible.length - limit)} anzeigen` : busy ? "Wird geladen …" : "Weitere Antworten laden"}</button>}
      </div>}
    </>
  );
}
