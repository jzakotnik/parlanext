import { NextResponse } from "next/server";
import { DocumentImportError, readDocumentUpload } from "@/lib/document-upload";
import { extractWordText } from "@/lib/word-import";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const file = await readDocumentUpload(req);
    const result = await extractWordText(new Uint8Array(await file.arrayBuffer()));
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const known = e instanceof DocumentImportError;
    return NextResponse.json(
      { error: known ? e.message : "Der Word-Import ist fehlgeschlagen. Bitte erneut versuchen." },
      { status: known ? e.status : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
