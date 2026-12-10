import { SCHWELLE, type FrageResult, type Hit } from "./types";

type Fundstelle = { hit: Hit; teilfragen: number[] };

/** Auswahl je Teilfrage: Beleg und manuelle Auswahl, sonst Treffer über der Schwelle. */
export function emailFundstellen(fragen: FrageResult[], picked: Record<string, string[]>, schwelle = SCHWELLE): Fundstelle[] {
  const documents = new Map<string, Fundstelle>();
  fragen.forEach((frage, index) => {
    const selected = new Set(picked[frage.id] ?? []);
    const hasSelection = frage.treffer.some((hit) => selected.has(hit.id));
    for (const hit of frage.treffer) {
      if (hit.id !== frage.beleg?.hitId && !selected.has(hit.id) && (hasSelection || hit.relevanz < schwelle)) continue;
      const existing = documents.get(hit.id);
      if (existing) {
        if (!existing.teilfragen.includes(index + 1)) existing.teilfragen.push(index + 1);
      } else documents.set(hit.id, { hit, teilfragen: [index + 1] });
    }
  });
  return [...documents.values()];
}

function datum(value: string | null) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString("de-DE", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" })
    : "Datum unbekannt";
}

function pdfLink(value: string | null, origin: string) {
  if (!value) return null;
  try {
    const url = new URL(value, origin);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

export function erstelleEmailEntwurf(
  fragen: FrageResult[], picked: Record<string, string[]>, origin: string, schwelle = SCHWELLE,
) {
  const fundstellen = emailFundstellen(fragen, picked, schwelle);
  const fragenText = fragen.map((frage, i) => `${i + 1}. ${frage.text}`).join("\n\n");
  const fundstellenText = fundstellen.length ? fundstellen.map(({ hit, teilfragen }, i) => {
    const pdf = pdfLink(hit.pdf_url, origin);
    return [
      `${i + 1}. Drucksache ${hit.dokumentnummer} – ${hit.titel}`,
      `   Datum: ${datum(hit.datum)} · Zu Teilfrage${teilfragen.length === 1 ? "" : "n"}: ${teilfragen.join(", ")}`,
      ...(hit.demo ? ["   Demo-Daten: fiktive Fundstelle."] : []),
      `   Volltext: ${new URL(`/antwort/${encodeURIComponent(hit.id)}`, origin).href}`,
      ...(pdf ? [`   PDF: ${pdf}`] : []),
    ].join("\n");
  }).join("\n\n") : "Zu den Teilfragen wurden keine relevanten Fundstellen für diesen Entwurf übernommen.";

  const text = `Liebe/r XY,

wir haben vom BMZ untenstehende Bitte um Zulieferung zu einer parlamentarischen Anfrage erhalten.

Die Frist ist XXX.

[Optional bei mehreren zuliefernden Teams]: Bitte klärt möglichst schnell untereinander die Zuständigkeit der Federführung in der Beantwortung.
Analog zur Federführung im BMZ empfehlen wir, dass die Federführung bei xy liegt.

Zu bearbeitende Teilfragen

${fragenText}

Gefundene parlamentarische Anfragen und Antworten

Die folgenden Fundstellen können bei der Bearbeitung helfen:

${fundstellenText}

7 Hinweise für die Bearbeitung

• Antworten der BReg bei parlamentarischen Anfragen werden grundsätzlich online veröffentlicht. Einschränkungen (Anonymisierung, Geheimhaltung, vertrauliche Übermittlungen, etc.) sind mit BR abzustimmen.

• Auslegung der Fragen bitte immer gemeinsam mit BMZ vornehmen.

• Anders als bei BE o.ä. Zulieferungen ans BMZ bitte vollständig, aber kurz und knapp und allgemein verständlich zuliefern. Bitte nur zuliefern, was explizit gefragt wurde.

• Bei bereits öffentlich zugänglichen Informationen genügt ein Quellenverweis (bspw. BMZ-Transparenzportal, OECD, EU, KfW-Webseite, Projektwebseiten).

• Im SharePoint sind alle bisherigen parlamentarischen Anfragen eingetragen. Gleiche oder ähnliche Anfragen können bei der Beantwortung helfen.

• Bei Bedarf sind zentrale Bereiche (BRb1, COa...) einzubinden.

• Bei internen Abstimmungen bitte das Postfachteam (parlamentarischeanfragenfz@kfw.de) in Kopie nehmen.

5 Vorgaben für die Zulieferung ans Ministerium

• Rechtlicher Disclaimer anpassen und in der Zulieferung als Teil des E-Mailtextes verwenden (vor Grußformel und Signatur).

• KfW Funktionspostfächer bzgl. Parlamentarischer Anfragen in Kopie nehmen: ParlamentarischeAnfragenFZ@kfw.de & ParlamentarischeAnfragen@kfw.de

• E-Mail-Betreff nicht verändern

• KfW-interne Korrespondenz aus dem E-Mail-Verlauf löschen

• Vertraulicher Versand der Zulieferung: mindestens vertraulich, bei besonders sensiblen Informationen streng vertraulich

Im Wissensmanagement finden sich weitere wichtige aktuelle Hinweise (zu Inhalt und Form der Zulieferungen, rechtlichen Grundlagen, Prozess in der FZ etc.), die unbedingt zu beachten sind!

Mit freundlichen Grüßen

[Name]

Postfachteam Parlamentarische Anfragen
LPa1 | Strategische Geschäftsentwicklung`;

  return { text, anzahlFundstellen: fundstellen.length };
}
