import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { pruefe, zerlege } from "../src/lib/check";
import { env } from "../src/lib/env";

test("Suchumfang richtet sich nach der Gesamtzahl der Teilfragen", async (t) => {
  const saved = { ...env };
  let count = 6;
  const prompts: string[] = [];
  const question = (i: number) => ({
    text: `Welche KfW-Vorhaben zur Wasserversorgung im Senegal gab es im Jahr ${2020 + i}?`,
    entitaeten: ["Senegal"],
    // Absichtlich immer zehn: die App muss die Grenze auch bei KI-Abweichungen erzwingen.
    varianten: Array.from({ length: 10 }, (_, j) => `KfW Wasserversorgung Senegal ${2020 + i} Variante ${j + 1}`),
  });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const system: string = body.messages[0].content;
    let result: unknown;
    if (system.includes("Zerlege den Text")) {
      prompts.push(system);
      result = { fragen: Array.from({ length: count }, (_, i) => question(i)) };
    } else if (system.includes("Du prüfst, ob eine Frage")) {
      result = {
        status: "nichts", treffer: null, zitat: null, begruendung: "Zeitraum nicht belegt.",
        offen: ["Zeitraum"], folgesuchen: ["KfW Senegal Nachsuche Bildung", "KfW Senegal Nachsuche Energie"],
      };
    } else {
      const input = JSON.parse(body.messages[1].content);
      result = { ergebnisse: input.dokumente.map((d: { index: number; passagen: string[] }) => ({
        index: d.index, stufe: "direkt", themen: [], begruendung: "KfW-Bezug",
        zitat: d.passagen[0],
      })) };
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  try {
    Object.assign(env, {
      endpoint: `http://127.0.0.1:${address.port}/v1`, apiKey: "local-test",
      chatDeployment: "test-chat", embeddingDeployment: undefined,
      dataDir: "/tmp/opencode/nonexistent-check-variants-index",
    });

    await t.test("Eine und genau fünf Teilfragen erhalten zehn generierte Varianten", async () => {
      for (count of [1, 5]) {
        const questions = await zerlege("Unnummerierte Anfrage, deren Teilfragen die KI erkennt.");
        assert.equal(questions.length, count);
        assert(questions.every((f) => f.varianten?.length === 10));
      }
    });

    await t.test("Ab sechs Teilfragen begrenzt die App die KI-Ausgabe auf zwei", async () => {
      count = 6;
      const logs: string[] = [];
      const questions = await zerlege("Unnummerierte Anfrage mit mehreren Aspekten.", (msg) => logs.push(msg));
      assert.equal(questions.length, 6);
      assert(questions.every((f) => f.varianten?.length === 2));
      assert(logs.some((msg) => msg.includes("2 Suchvarianten")));
      assert(prompts.at(-1)?.includes("bei mehr als 5 Einzelfragen erzeuge genau 2"));
      assert(prompts.at(-1)?.includes("Bei 2 Varianten:"));
    });

    await t.test("Sechs Teilfragen führen auch mit KfW-Ergänzungen und Nachsuchenvorschlägen nur je zwei Suchen aus", async () => {
      count = 6;
      const logs: string[] = [];
      const result = await pruefe({ text: "Anfrage", filter: { kfwRelevanz: true } }, (msg) => logs.push(msg));
      assert.equal(result.fragen.length, 6);
      for (const f of result.fragen) {
        assert.equal(f.varianten.length, 2);
        assert.equal(f.protokoll.length, 2);
        assert.deepEqual(f.protokoll.map((p) => p.query), f.varianten);
        assert(f.offen?.length); // Die KI hat tatsächlich Nachsuchenvorschläge geliefert.
        assert(f.protokoll.every((p) => !p.folgesuche));
      }
      assert(logs.includes("6 Teilfragen: höchstens 2 Suchanfragen je Teilfrage."));
    });

    await t.test("Genau fünf Teilfragen behalten den bisherigen Such- und Nachsuchumfang", async () => {
      count = 5;
      const result = await pruefe({ text: "Anfrage", filter: { kfwRelevanz: false } });
      assert.equal(result.fragen.length, 5);
      for (const f of result.fragen) {
        assert.equal(f.varianten.length, 10);
        assert.equal(f.protokoll.filter((p) => !p.folgesuche).length, 11);
        assert.equal(f.protokoll.filter((p) => p.folgesuche).length, 2);
      }
    });

    await t.test("Nachträglich bearbeitete Einzelfragen behalten den Kontext einer langen Anfrage", async () => {
      const result = await pruefe({ fragen: [question(0)], anzahlTeilfragen: 6, filter: { kfwRelevanz: true } });
      assert.equal(result.fragen.length, 1);
      assert.equal(result.fragen[0].varianten.length, 2);
      assert.equal(result.fragen[0].protokoll.length, 2);
    });

    await t.test("Explizite Fragenlisten und fehlende oder doppelte Varianten umgehen die Grenze nicht", async () => {
      const questions = Array.from({ length: 6 }, (_, i) => question(i));
      questions[0].varianten = [];
      questions[1].varianten = ["KfW Senegal", " kfw   SENEGAL ", "Wasserversorgung Senegal"];
      const result = await pruefe({ fragen: questions, anzahlTeilfragen: 1, filter: { kfwRelevanz: true } });
      assert.equal(result.fragen.length, 6);
      for (const f of result.fragen) {
        assert.equal(f.protokoll.length, 2);
        assert.equal(f.varianten.length, 2);
      }
      assert.deepEqual(result.fragen[1].varianten, ["KfW Senegal", "Wasserversorgung Senegal"]);
    });

    await t.test("Auch ohne KI laufen bei sechs Teilfragen höchstens zwei Suchanfragen", async () => {
      env.chatDeployment = undefined;
      const result = await pruefe({
        text: Array.from({ length: 6 }, (_, i) => `${i + 1}. ${question(i).text}`).join("\n"),
        filter: { kfwRelevanz: true },
      });
      assert.equal(result.fragen.length, 6);
      assert(result.fragen.every((f) => f.protokoll.length === 2));
    });
  } finally {
    Object.assign(env, saved);
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((e) => e ? reject(e) : resolve()));
  }
});
