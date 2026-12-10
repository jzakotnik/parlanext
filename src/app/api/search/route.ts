import { NextResponse } from "next/server";
import { browseAntworten, searchMitKfw } from "@/lib/search";
import { hasIndex, limits } from "@/lib/env";
import { kurz, logUsage } from "@/lib/usage";
import { z } from "zod";

const Input = z.object({
  query: z.string().max(500).default(""),
  filter: z.object({
    tags: z.array(z.string()).optional(), typ: z.string().optional(),
    von: z.string().optional(), bis: z.string().optional(), kfwRelevanz: z.boolean().optional(),
    institutionen: z.array(z.enum(["kfw", "ipex", "entwicklungsbank", "deg"])).max(4).optional(),
  }).default({}),
  limit: z.number().int().min(1).max(1000).default(100),
  offset: z.number().int().min(0).max(1000000).default(0),
});

export async function POST(req: Request) {
  try {
    const parsed = Input.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Ungültige Suchanfrage oder Filter." }, { status: 400 });
    const { query, filter, limit, offset } = parsed.data;
    const size = Math.min(limit, limits.sucheMax);
    if (!query.trim()) {
      const result = browseAntworten(filter, size, offset);
      return NextResponse.json({ ...result, mode: "browse", demo: !hasIndex(), max: limits.sucheMax });
    }
    const hits = await searchMitKfw(query.trim(), filter, size);
    logUsage("suche", { query: kurz(query, 300), filter, treffer: hits.length }, req);
    return NextResponse.json({ hits, mode: "search", total: hits.length, demo: !hasIndex(), max: limits.sucheMax });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Suche fehlgeschlagen" }, { status: 500 });
  }
}
