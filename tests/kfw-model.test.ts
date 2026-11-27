import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { bewerteKfw } from "../src/lib/kfw";
import { pruefeFrage } from "../src/lib/check";
import { env } from "../src/lib/env";
import type { Hit } from "../src/lib/types";

test("KI-Pipeline prüft Belege und erhält Fallbacks; KfW-Bezug allein ergibt keinen Antwortbeleg", async () => {
  const saved = { ...env };
  let mode: "gueltig" | "erfunden" | "doppelt" | "kaputt" | "check" = "gueltig";
  let calls = 0;
  const server = createServer(async (req, res) => {
    const buffers: Buffer[] = [];
    for await (const data of req) buffers.push(Buffer.from(data));
    const body = JSON.parse(Buffer.concat(buffers).toString());
    calls++;
    const bewertung = body.messages[0].content.includes("Du prüfst, ob eine Frage");
    const input = !bewertung ? JSON.parse(body.messages[1].content) : null;
    const ergebnisse = input?.dokumente.map((d: { index: number; passagen: string[] }) => ({
      index: d.index,
      stufe: "indirekt",
      themen: ["Haushalt und Finanzielle Zusammenarbeit"],
      begruendung: "Die genannten Rahmenbedingungen könnten die Entwicklungsfinanzierung betreffen; die konkrete KfW-Betroffenheit ist nicht belegt.",
      zitat: mode === "erfunden" ? "Diese erfundene Aussage steht in keiner der gelieferten Quellen." : d.passagen[0],
    }));
    if (mode === "doppelt") ergebnisse.push(ergebnisse[0]);
    const content = mode === "kaputt" ? "{keine gültige JSON-Antwort" : JSON.stringify(bewertung ? {
      status: "nichts", treffer: null, zitat: null,
      begruendung: "Die Quellen belegen keine Auszahlungen für Senegal im Jahr 2030.",
      offen: ["Auszahlungen Senegal 2030"], folgesuchen: [],
    } : { ergebnisse });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  try {
    Object.assign(env, {
      endpoint: `http://127.0.0.1:${address.port}/v1`, apiKey: "local-test",
      chatDeployment: "test-chat", embeddingDeployment: undefined,
      dataDir: "/tmp/opencode/nonexistent-kfw-model-test-index",
    });
    const hit: Hit = {
      id: "1", titel: "Haushalt", dokumentnummer: "21/1", datum: "2026-06-01",
      vorgangstyp: "Kleine Anfrage", tags: [], pdf_url: null, relevanz: 0.6,
      passage: "Die Verpflichtungsermächtigungen für die Finanzielle Zusammenarbeit werden gekürzt.",
    };
    assert.equal((await bewerteKfw([hit], "Haushalt"))[0].kfwRelevanz?.bewertung, "ki");
    for (const fehler of ["erfunden", "doppelt", "kaputt"] as const) {
      mode = fehler;
      const logs: string[] = [];
      const result = await bewerteKfw([hit], "Haushalt", (m) => logs.push(m));
      assert.equal(result[0].kfwRelevanz?.bewertung, "heuristik", fehler);
      assert(logs.some((m) => m.includes("regelbasierte") || m.includes("regelbasierter")));
    }
    mode = "check";
    const result = await pruefeFrage({
      text: "Welche Auszahlungen für Wasserversorgung im Senegal gab es 2030?",
      varianten: ["Wasserversorgung", "Finanzielle Zusammenarbeit"],
    }, 0, { kfwRelevanz: true });
    assert(result.treffer.some((h) => h.kfwRelevanz?.bewertung === "ki"));
    assert.equal(result.status, "nichts");
    assert.equal(result.beleg, null);
    assert(calls >= 6);
  } finally {
    Object.assign(env, saved);
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((e) => e ? reject(e) : resolve()));
  }
});
