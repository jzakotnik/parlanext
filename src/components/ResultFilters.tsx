"use client";
import { useId, useMemo, useState } from "react";
import type { Hit, KfwRelevanz } from "@/lib/types";
import { profil } from "@/lib/kfw-profile";
import { datumUngueltig, filterAnzahl, filterErgebnisse, inhaltsthemen, kfwStufe, LEERE_FILTER, type ErgebnisFilter } from "@/lib/result-filters";

const STUFEN: { id: KfwRelevanz["stufe"]; label: string; text: string; icon: string }[] = [
  { id: "direkt", label: "Direkter Bezug", text: "KfW ausdrücklich genannt", icon: "◎" },
  { id: "indirekt", label: "Indirekter Bezug", text: "Mögliche Auswirkungen auf die KfW", icon: "↗" },
  { id: "thematisch", label: "Thematische Nähe", text: "Verwandte Aufgaben und Themen", icon: "≈" },
  { id: "keine", label: "Kein Bezug belegt", text: "In den ausgewerteten Passagen", icon: "○" },
];
const THEMA_KURZ = ["Haushalt & FZ", "Finanzierung", "Standards & Wirkung", "Länderrisiken", "Klima & Wiederaufbau"];
const displayDate = (s: string) => s ? s.split("-").reverse().join(".") : "";
const toggle = <T,>(list: T[], item: T) => list.includes(item) ? list.filter((v) => v !== item) : [...list, item];

export default function ResultFilters({ hits, value, onChange, busy = false }: {
  hits: Hit[]; value: ErgebnisFilter; onChange: (f: ErgebnisFilter) => void; busy?: boolean;
}) {
  const [tab, setTab] = useState<"kfw" | "datum" | "themen">("kfw");
  const id = useId();
  const count = filterAnzahl(value);
  const update = (patch: Partial<ErgebnisFilter>) => onChange({ ...value, ...patch });
  const facets = useMemo(() => {
    const kfwHits = filterErgebnisse(hits, { ...value, kfw: [] });
    const themaHits = filterErgebnisse(hits, { ...value, themen: [] });
    return {
      kfw: STUFEN.map((s) => kfwHits.filter((h) => kfwStufe(h) === s.id).length),
      themen: profil.themen.map((t) => themaHits.filter((h) => inhaltsthemen(h).includes(t.label)).length),
      total: filterErgebnisse(hits, value).length,
    };
  }, [hits, value]);
  const tabs = [
    { id: "kfw" as const, label: "KfW-Bezug", count: value.kfw.length },
    { id: "datum" as const, label: "Datum", count: Number(!!value.von || !!value.bis) },
    { id: "themen" as const, label: "Inhaltsthemen", count: value.themen.length },
  ];
  function zeitraum(tage: number) {
    const end = new Date();
    const start = new Date(end);
    start.setDate(start.getDate() - tage + 1);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    update({ von: iso(start), bis: iso(end) });
  }
  return <section className="result-filters card" aria-label="Ergebnisse filtern und sortieren" aria-busy={busy}>
    <div className="rf-heading">
      <div><span className="rf-eyebrow">Recherche verfeinern</span><h2>Filter & Sortierung</h2></div>
      <div className="rf-total" aria-live="polite"><strong>{facets.total}</strong><span>von {hits.length}<br />Fundstellen</span></div>
    </div>
    <div className="rf-toolbar">
      <div className="rf-tabs" role="tablist" aria-label="Filterbereiche">
        {tabs.map((t, index) => <button key={t.id} type="button" role="tab" id={`${id}-${t.id}`}
          aria-controls={`${id}-panel-${t.id}`} aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1}
          onClick={() => setTab(t.id)} onKeyDown={(e) => {
            const next = e.key === "ArrowRight" ? (index + 1) % tabs.length : e.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
            if (next < 0) return;
            e.preventDefault(); setTab(tabs[next].id);
            e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
          }}>{t.label}{t.count > 0 && <span>{t.count}</span>}</button>)}
      </div>
      <label className="rf-sort">Sortieren
        <select value={value.sortierung} onChange={(e) => update({ sortierung: e.target.value as ErgebnisFilter["sortierung"] })}>
          <option value="empfohlen">Empfohlene Reihenfolge</option>
          <option value="neueste">Neueste zuerst</option>
          <option value="aelteste">Älteste zuerst</option>
          <option value="kfw">KfW-Bezug zuerst</option>
          <option value="aehnlichkeit">Höchste Suchähnlichkeit</option>
        </select>
      </label>
    </div>
    <div id={`${id}-panel-kfw`} role="tabpanel" aria-labelledby={`${id}-kfw`} hidden={tab !== "kfw"} className="rf-panel">
      <p>Welche Verbindung zur KfW interessiert Sie? Mehrere Optionen sind kombinierbar.</p>
      <div className="rf-options">
        {STUFEN.map((s, i) => <button type="button" key={s.id} className={`rf-option rf-${s.id}`}
          aria-pressed={value.kfw.includes(s.id)} onClick={() => update({ kfw: toggle(value.kfw, s.id) })}>
          <span className="rf-option-icon" aria-hidden>{s.icon}</span>
          <span className="rf-option-text"><b>{s.label}</b><small>{s.text}</small></span>
          <span className="rf-count">{facets.kfw[i]}</span>
        </button>)}
      </div>
      <small className="rf-note">KI-Einordnung oder regelbasierter Hinweis aus den gefundenen Passagen.</small>
    </div>
    <div id={`${id}-panel-datum`} role="tabpanel" aria-labelledby={`${id}-datum`} hidden={tab !== "datum"} className="rf-panel">
      <p>Grenzen Sie die Fundstellen nach dem Datum der Drucksache ein.</p>
      <div className="rf-presets">
        {[[30, "Letzte 30 Tage"], [90, "Letzte 90 Tage"], [365, "Letzte 12 Monate"]].map(([days, label]) =>
          <button className="btn" type="button" key={days} onClick={() => zeitraum(Number(days))}>{label}</button>)}
        <button className="btn ghost" type="button" onClick={() => update({ von: "", bis: "" })}>Gesamter Zeitraum</button>
      </div>
      <div className="rf-dates">
        <label>Von<input className="input" type="date" value={value.von} max={value.bis || undefined} aria-invalid={datumUngueltig(value)} onChange={(e) => update({ von: e.target.value })} /></label>
        <span aria-hidden>→</span>
        <label>Bis<input className="input" type="date" value={value.bis} min={value.von || undefined} aria-invalid={datumUngueltig(value)} onChange={(e) => update({ bis: e.target.value })} /></label>
      </div>
      {datumUngueltig(value) && <p className="rf-date-error" role="alert">Das Startdatum muss vor oder auf dem Enddatum liegen.</p>}
    </div>
    <div id={`${id}-panel-themen`} role="tabpanel" aria-labelledby={`${id}-themen`} hidden={tab !== "themen"} className="rf-panel">
      <p>Wählen Sie Ihre Inhaltsschwerpunkte. Mindestens eines der gewählten Themen muss passen.</p>
      <div className="rf-topics">
        {profil.themen.map((t, i) => <button type="button" key={t.label} aria-pressed={value.themen.includes(t.label)}
          className="rf-topic" onClick={() => update({ themen: toggle(value.themen, t.label) })}>
          <span className="rf-check" aria-hidden>{value.themen.includes(t.label) ? "✓" : "+"}</span>
          <span><b>{THEMA_KURZ[i] ?? t.label}</b><small>{t.label}</small></span>
          <span className="rf-count">{facets.themen[i]}</span>
        </button>)}
      </div>
    </div>
    <div className="rf-footer">
      <div className="rf-active">
        {value.kfw.map((s) => <button type="button" className="rf-chip" key={s} onClick={() => update({ kfw: toggle(value.kfw, s) })} aria-label={`${STUFEN.find((v) => v.id === s)?.label} entfernen`}>{STUFEN.find((v) => v.id === s)?.label} <span aria-hidden>×</span></button>)}
        {(value.von || value.bis) && <button type="button" className="rf-chip" onClick={() => update({ von: "", bis: "" })} aria-label="Datumsfilter entfernen">{value.von ? `Ab ${displayDate(value.von)}` : ""}{value.bis ? ` bis ${displayDate(value.bis)}` : ""} <span aria-hidden>×</span></button>}
        {value.themen.map((t) => <button type="button" className="rf-chip" key={t} onClick={() => update({ themen: toggle(value.themen, t) })} aria-label={`${t} entfernen`}>{t} <span aria-hidden>×</span></button>)}
        {count === 0 && <span className="rf-note">Alle geladenen Fundstellen · keine Einschränkung</span>}
      </div>
      {(count > 0 || value.sortierung !== "empfohlen") && <button type="button" className="rf-reset" onClick={() => onChange({ ...LEERE_FILTER })}>Zurücksetzen ↺</button>}
    </div>
    <p className="rf-scope">Filter und Sortierung gelten für die {hits.length} geladenen Fundstellen{busy ? " · Suche läuft …" : ""}.</p>
  </section>;
}
