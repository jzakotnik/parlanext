"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CheckResponse, Filter, FrageResult } from "@/lib/types";
import { tokens } from "@/lib/tokens";
import LiveLog, { type LogLine } from "./LiveLog";
import { HitCard, KfwToggle, StatusBadge, fmtDate, pct } from "./ui";
import { KFW_LABEL } from "@/lib/kfw-profile";
import ResultFilters from "./ResultFilters";
import { filterErgebnisse, LEERE_FILTER, type ErgebnisFilter } from "@/lib/result-filters";
import { MAX_QUERY_TEXT, DOCUMENT_MAX_BYTES, PDF_MAX_PAGES } from "@/lib/input-limits";
import { erstelleEmailEntwurf } from "@/lib/email-draft";
import EmailDraftDialog from "./EmailDraftDialog";

export default function CheckWorkspace() {
  const [text, setText] = useState("");
  const documentInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importInfo, setImportInfo] = useState("");
  const [importError, setImportError] = useState("");
  const tooLong = text.length > MAX_QUERY_TEXT;
  const [filter, setFilter] = useState<Filter>({ kfwRelevanz: true });
  const [data, setData] = useState<CheckResponse | null>(null);
  const [fragen, setFragen] = useState<FrageResult[]>([]);
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [emailDraft, setEmailDraft] = useState<ReturnType<typeof erstelleEmailEntwurf> | null>(null);
  const [newQ, setNewQ] = useState("");
  // Änderungen an den Suchanfragen starten die Suche erst nach einer Wartezeit; jede weitere Änderung setzt den Zähler zurück
  const WARTEZEIT = 10;
  const [shown, setShown] = useState<Record<string, number>>({}); // sichtbare Fundstellen je Einzelfrage
  const [pending, setPending] = useState<{ i: number; v: string[]; left: number } | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [resultFilter, setResultFilter] = useState<ErgebnisFilter>({ ...LEERE_FILTER });

  async function importDocument(file: File) {
    if (busy || importing) return;
    setImportInfo(""); setImportError("");
    const isPdf = file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf";
    const isWord = /\.(docx|doc)$/i.test(file.name) || [
      "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ].includes(file.type);
    if (!isPdf && !isWord) {
      setImportError("Bitte eine PDF- oder Word-Datei (.pdf, .docx, .doc) auswählen."); return;
    }
    if (file.size > DOCUMENT_MAX_BYTES) {
      setImportError("Die Datei ist zu groß. Erlaubt ist höchstens 1 MB."); return;
    }
    setImporting(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(isPdf ? "/api/import-pdf" : "/api/import-word", { method: "POST", body });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? (response.status === 413
        ? "Die Datei ist für den Upload zu groß. Bitte eine kleinere Datei auswählen."
        : "Der Datei-Import ist fehlgeschlagen. Bitte erneut versuchen."));
      if (typeof result?.text !== "string" || !result.text.trim()) throw new Error("In dieser Datei wurde kein Text gefunden.");
      setText((current) => current.trim() ? `${current.trimEnd()}\n\n${result.text}` : result.text);
      const source = isPdf ? ` aus ${result.pages} Seite${result.pages === 1 ? "" : "n"}` : " aus der Word-Datei";
      setImportInfo(`${file.name}: Text${source} eingefügt. Bitte vor dem Prüfen durchsehen.${result.emptyPages ? ` ${result.emptyPages} Seite(n) enthalten keinen auslesbaren Text; bei Scans ist eine Texterkennung (OCR) nötig.` : ""}`);
    } catch (e) {
      setImportError(e instanceof Error && e.name !== "TypeError" ? e.message : "Die Datei konnte nicht hochgeladen werden. Bitte die Verbindung prüfen und erneut versuchen.");
    } finally { setImporting(false); }
  }

  /** Ruft die Prüfung als Stream ab: Fortschrittszeilen laufen live ins Log, am Ende kommt das Ergebnis. */
  async function call(body: unknown): Promise<CheckResponse> {
    const t0 = Date.now();
    setLog([]);
    const r = await fetch("/api/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(body as object), stream: true }) });
    if (!r.ok || !r.body) throw new Error("Die Prüfung ist fehlgeschlagen. Bitte erneut versuchen.");
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let result: CheckResponse | null = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (value) buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = done ? "" : lines.pop() ?? "";
      for (const l of lines) {
        if (!l.trim()) continue;
        const ev = JSON.parse(l);
        if (ev.type === "log") setLog((cur) => [...cur, { t: Date.now() - t0, msg: ev.msg, level: ev.level }]);
        else if (ev.type === "result") result = ev.data;
        else if (ev.type === "error") throw new Error("Die Prüfung ist fehlgeschlagen. Bitte erneut versuchen.");
      }
      if (done) break;
    }
    if (!result) throw new Error("Die Verbindung zum Server wurde vor dem Ergebnis unterbrochen (Proxy-Timeout oder Neustart der App). Bitte erneut versuchen; Hinweise stehen im README unter Fehlerbehebung.");
    return result;
  }

  async function run() {
    if (busy || importing || tooLong || !text.trim()) return;
    setPending(null); setShown({});
    setBusy(true); setErr(null); setPicked({});
    try {
      const res = await call({ text, filter });
      setData(res); setFragen(res.fragen); setSel(0);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); setLog([]); }
  }

  useEffect(() => {
    if (!pending) return;
    if (pending.left <= 0) {
      if (busy || importing) return; // läuft schon eine Suche oder ein Import: danach starten
      const { i, v } = pending;
      setPending(null);
      rerun(i, v);
      return;
    }
    const t = setTimeout(() => setPending((p) => (p ? { ...p, left: p.left - 1 } : p)), 1000);
    return () => clearTimeout(t);
  }, [pending, busy, importing]); // eslint-disable-line react-hooks/exhaustive-deps

  const aendern = (i: number, v: string[]) => setPending({ i, v, left: WARTEZEIT });

  async function rerun(i: number, varianten: string[]) {
    const f = fragen[i];
    setBusy(true); setErr(null);
    try {
      const res = await call({ fragen: [{ text: f.text, entitaeten: f.entitaeten, varianten }], filter, anzahlTeilfragen: fragen.length });
      setFragen((cur) => cur.map((x, j) => (j === i ? { ...res.fragen[0], id: x.id } : x)));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); setLog([]); }
  }

  const f = fragen[sel];
  const SCHRITT = data?.limits?.anzeige ?? 20;
  const varianten = f ? (pending && pending.i === sel ? pending.v : f.varianten) : [];
  const variantenVoll = fragen.length > 5 && varianten.length >= 2;
  const terms = useMemo(() => (f ? tokens(f.text + " " + f.varianten.join(" ")) : []), [f]);
  const nearest = f && f.status === "nichts" ? f.treffer[0] : undefined;
  const visible = useMemo(() => filterErgebnisse(f?.treffer ?? [], resultFilter), [f, resultFilter]);

  function togglePick(fid: string, hitId: string) {
    setPicked((p) => {
      const cur = p[fid] ?? [];
      return { ...p, [fid]: cur.includes(hitId) ? cur.filter((x) => x !== hitId) : [...cur, hitId] };
    });
  }

  function vermerk() {
    const lines = [`# Recherchevermerk – Anfragen-Check`, `Stand: ${fmtDate(new Date().toISOString())}`, ""];
    fragen.forEach((q, i) => {
      lines.push(`## Frage ${i + 1}: ${q.text}`, `Status: ${q.status === "beantwortet" ? "Beantwortet" : q.status === "teilweise" ? "Teilweise beantwortet" : "Nichts gefunden"}`);
      if (q.begruendung) lines.push(`Begründung: ${q.begruendung}`);
      const ids = new Set([...(picked[q.id] ?? []), ...(q.beleg ? [q.beleg.hitId] : [])]);
      q.treffer.filter((h) => ids.has(h.id)).forEach((h) => {
        lines.push(`- Fundstelle: ${h.dokumentnummer} vom ${fmtDate(h.datum)} – ${h.titel}${h.pdf_url ? ` (${h.pdf_url})` : ""}`);
        if (q.beleg?.hitId === h.id) lines.push(`  > „${q.beleg.zitat}“`);
        if (h.kfwRelevanz) {
          lines.push(`  KfW-Relevanz: ${KFW_LABEL[h.kfwRelevanz.stufe]} (${h.kfwRelevanz.bewertung === "ki" ? "KI" : "regelbasierter Hinweis"})`,
            `  Themen: ${h.kfwRelevanz.themen.join(", ") || "–"}`, `  Einordnung: ${h.kfwRelevanz.begruendung}`);
          if (h.kfwRelevanz.zitat) lines.push(`  Textgrundlage: „${h.kfwRelevanz.zitat}“`);
        }
      });
      lines.push(`Suchanfragen: ${q.protokoll.map((p) => `„${p.query}“ (${p.treffer}${p.folgesuche ? ", Nachsuche" : ""})`).join("; ")}`, "");
    });
    const blob = new Blob([lines.join("\n")], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "recherchevermerk.md"; a.click();
  }

  const counts = fragen.reduce((a, q) => ({ ...a, [q.status]: (a[q.status] ?? 0) + 1 }), {} as Record<string, number>);

  return (
    <>
      <section className="hero">
        <h1>Parlament Buddy</h1>
      </section>

      <div className={`composer-row ${busy ? "live" : ""}`}>
      <div className="card composer">
        <div className="document-import">
          <input ref={documentInput} type="file" accept=".pdf,.docx,.doc,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden disabled={busy || importing}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void importDocument(file);
            }} />
          <button type="button" className="btn ghost" onClick={() => documentInput.current?.click()} disabled={busy || importing}
            aria-describedby="document-help">{importing ? "Datei wird eingelesen …" : "PDF / Word hochladen"}</button>
          <span id="document-help">PDF, DOCX, DOC · Bis 1 MB · PDF bis {PDF_MAX_PAGES} Seiten · Text wird unten ergänzt</span>
        </div>
        <div className="import-status" role="status">{importing ? "Der Text wird aus der Datei ausgelesen …" : importInfo}</div>
        {importError && <div className="banner import-message" role="alert">{importError}</div>}
        <label className="sr" htmlFor="anfrage">Anfrage, Frage oder Stichworte</label>
        <textarea id="anfrage" value={text} onChange={(e) => setText(e.target.value)}
          aria-invalid={tooLong} aria-describedby={tooLong ? "anfrage-length" : undefined}
          placeholder="Anfrage, einzelne Frage oder Stichworte einfügen – oder eine PDF- oder Word-Datei hochladen …"
          onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") run(); }} />
        {tooLong && <div id="anfrage-length" className="banner import-message" role="alert">
          Der Text enthält {text.length.toLocaleString("de-DE")} Zeichen. Bitte auf höchstens 12.000 Zeichen kürzen oder in mehrere Prüfungen aufteilen. Es wurde nichts abgeschnitten.
        </div>}
        <div className="bar">
          <KfwToggle value={!!filter.kfwRelevanz} onChange={(kfwRelevanz) => setFilter({ ...filter, kfwRelevanz })} disabled={busy} />
          <label className="toggle">ab <input type="date" className="input" style={{ padding: "2px 8px" }} value={filter.von ?? ""} onChange={(e) => setFilter({ ...filter, von: e.target.value || undefined })} /></label>
          <span className="spacer" />
          <button className="btn primary" onClick={run} disabled={busy || importing || tooLong || !text.trim()}>{busy ? "Prüfe …" : "Prüfen"} <span aria-hidden>→</span></button>
        </div>
      </div>
      {busy && <LiveLog lines={log} busy={busy} />}
      </div>

      {err && <div className="banner" role="alert" style={{ marginTop: 16 }}>{err}</div>}

      {data && f && (
        <div className="workspace">
          {/* links: Einzelfragen */}
          <aside aria-label="Einzelfragen">
            <h2 className="col-title">Einzelfragen · {fragen.length}</h2>
            <div className="row" style={{ margin: "0 4px 12px" }}>
              {(["beantwortet", "teilweise", "nichts"] as const).map((s) => counts[s] ? <StatusBadge key={s} status={s} /> : null)}
            </div>
            {fragen.map((q, i) => (
              <button key={q.id} className="qitem fade" aria-current={i === sel} onClick={() => setSel(i)}>
                <span className="row"><span className="n">Frage {i + 1}</span><span className="spacer" /><StatusBadge status={q.status} /></span>
                <p>{q.text}</p>
              </button>
            ))}
          </aside>

          {/* Mitte: Suchanfragen + Belege */}
          <main className="stack" key={f.id} aria-live="polite">
            <div className="card panel fade">
              <div className="row"><StatusBadge status={f.status} />
                {f.bewertung === "heuristik" && <span className="tag" title="Ohne KI-Bewertung – nur Ähnlichkeitsschwelle">Heuristik</span>}
              </div>
              <h2 style={{ marginTop: 12 }}>{f.text}</h2>
              {f.entitaeten.length > 0 && <div className="row sect">{f.entitaeten.map((e) => <span key={e} className="tag ent">{e}</span>)}</div>}

              <div className="sect">
                <h3 style={{ fontSize: 15, marginBottom: 8 }}>Suchanfragen <span className="tag">bearbeitbar</span>
                  {fragen.length > 5 && <span className="tag">max. 2 je Teilfrage</span>}
                </h3>
                <div className="row">
                  {varianten.map((v) => (
                    <span key={v} className="chip">{v}
                      <button aria-label={`Suchanfrage „${v}“ entfernen`} onClick={() => aendern(sel, varianten.filter((x) => x !== v))}>×</button>
                    </span>
                  ))}
                  <form className="addq" onSubmit={(e) => { e.preventDefault(); if (newQ.trim() && !variantenVoll) { aendern(sel, [...varianten, newQ.trim()]); setNewQ(""); } }}>
                    <input aria-label="Suchanfrage hinzufügen" placeholder={variantenVoll ? "Zum Ersetzen erst eine entfernen" : "+ Suchanfrage"} disabled={variantenVoll} value={newQ} onChange={(e) => setNewQ(e.target.value)} />
                  </form>
                </div>
                {pending && pending.i === sel && (
                  <div className="pendingbar" role="status" aria-live="polite">
                    <span>{busy ? "Neue Suche startet, sobald die laufende fertig ist …" : <>Neue Suche startet in <b>{pending.left} s</b> – weitere Änderungen setzen den Zähler zurück.</>}</span>
                    <span className="spacer" />
                    <button className="btn" onClick={() => { const { i, v } = pending; setPending(null); rerun(i, v); }} disabled={busy}>Jetzt suchen</button>
                    <button className="btn ghost" onClick={() => setPending(null)}>Verwerfen</button>
                    <span className="pb-track" aria-hidden><i style={{ width: `${(pending.left / WARTEZEIT) * 100}%` }} /></span>
                  </div>
                )}
              </div>

              <div className="verdict">
                {f.beleg ? (
                  <>
                    <b>{f.status === "beantwortet" ? "Beantwortet – Beleg:" : "Teilweise beantwortet – Beleg:"}</b> {f.begruendung}
                    {f.offen?.length ? <p style={{ margin: "6px 0 0", color: "var(--ink-2)", fontSize: 14 }}>Nicht abgedeckt: {f.offen.join("; ")}</p> : null}
                    {(() => { const h = f.treffer.find((t) => t.id === f.beleg!.hitId); return (
                      <blockquote className="quote">„{f.beleg!.zitat}“
                        {h && <cite>{h.dokumentnummer} · {fmtDate(h.datum)} · <a href={`/antwort/${encodeURIComponent(h.id)}`}>Volltext</a>{h.pdf_url && <> · <a href={h.pdf_url} target="_blank" rel="noreferrer">PDF ↗</a></>}</cite>}
                      </blockquote>); })()}
                  </>
                ) : (
                  <>
                    <b>Kein belegbares Ergebnis.</b> {f.begruendung}
                    {f.offen?.length ? <p style={{ margin: "8px 0 0", color: "var(--ink-2)", fontSize: 14 }}>Offen: {f.offen.join("; ")}</p> : null}
                    {nearest && <p style={{ margin: "8px 0 0", color: "var(--ink-2)", fontSize: 14 }}>Nächster Treffer: {nearest.dokumentnummer} (Suchähnlichkeit {pct(nearest.relevanz)}; kein verifizierter Antwortbeleg).</p>}
                  </>
                )}
              </div>
            </div>

            <ResultFilters hits={f.treffer} value={resultFilter} busy={busy} onChange={(v) => { setResultFilter(v); setShown({}); }} />
            <h2 className="col-title" style={{ marginBottom: 0 }}>Fundstellen · {visible.length} von {f.treffer.length}{visible.length > (shown[f.id] ?? SCHRITT) ? ` (${Math.min(shown[f.id] ?? SCHRITT, visible.length)} angezeigt)` : ""}</h2>
            <div className="list">
              {busy && <div className="skeleton" />}
              {visible.slice(0, shown[f.id] ?? SCHRITT).map((h) => (
                <HitCard key={h.id} hit={h} terms={terms}
                  picked={(picked[f.id] ?? []).includes(h.id)} onPick={() => togglePick(f.id, h.id)} />
              ))}
              {visible.length > (shown[f.id] ?? SCHRITT) && (
                <div className="row" style={{ justifyContent: "center", gap: 10 }}>
                  <button className="btn" onClick={() => setShown((s) => ({ ...s, [f.id]: (s[f.id] ?? SCHRITT) + SCHRITT }))}>
                    Weitere {Math.min(SCHRITT, visible.length - (shown[f.id] ?? SCHRITT))} anzeigen ({visible.length - (shown[f.id] ?? SCHRITT)} übrig)
                  </button>
                  <button className="btn ghost" onClick={() => setShown((s) => ({ ...s, [f.id]: visible.length }))}>Alle anzeigen</button>
                </div>
              )}
              {!visible.length && <div className="card empty">
                <p>{f.treffer.length ? "Keine Fundstellen mit dieser Filterkombination." : "Keine Fundstellen mit diesen Suchanfragen."}</p>
                {f.treffer.length > 0 && <button className="btn" onClick={() => setResultFilter({ ...LEERE_FILTER })}>Ergebnisfilter zurücksetzen</button>}
              </div>}
            </div>
          </main>

          {/* rechts: Protokoll */}
          <aside className="stack sticky" aria-label="Rechercheprotokoll">
            <div className="card log">
              <h2 className="col-title" style={{ margin: 0 }}>Rechercheprotokoll</h2>
              <ol>{f.protokoll.map((p) => <li key={p.query}>„{p.query}“ <span className="tag">{p.treffer} Treffer</span>{p.folgesuche && <> <span className="tag">Nachsuche</span></>}</li>)}</ol>
              <p style={{ color: "var(--ink-3)", margin: "10px 0 0" }}>
                Filter: {[filter.von && `ab ${fmtDate(filter.von)}`].filter(Boolean).join(", ") || "keine"} · Schwelle {pct(data.schwelle)}
                <br />Modus: {data.modus.ki ? "KI-Bewertung" : "ohne KI"} · {data.modus.datenbank ? "Suchindex" : "Demo-Daten"}
              </p>
            </div>
            <div className="card log">
              <h2 className="col-title" style={{ margin: 0 }}>Export</h2>
              <p style={{ color: "var(--ink-2)" }}>Recherchevermerk mit Status je Einzelfrage, Zitaten und gewählten Fundstellen.</p>
              <button className="btn primary" style={{ padding: "9px 16px", fontSize: 14 }} onClick={vermerk}>Vermerk herunterladen</button>
              <p style={{ color: "var(--ink-2)" }}>
                E-Mail nach deinem Template mit allen Teilfragen, Belegen und gewählten Fundstellen.
                Ohne Auswahl je Teilfrage: Treffer ab {pct(data.schwelle)} Suchähnlichkeit.
              </p>
              <button type="button" className="btn" disabled={busy || !!pending}
                onClick={() => setEmailDraft(erstelleEmailEntwurf(fragen, picked, window.location.origin, data.schwelle))}>
                E-Mail-Entwurf erstellen
              </button>
            </div>
          </aside>
        </div>
      )}
      {emailDraft && <EmailDraftDialog initialText={emailDraft.text} anzahlFundstellen={emailDraft.anzahlFundstellen}
        onClose={() => setEmailDraft(null)} />}
    </>
  );
}
