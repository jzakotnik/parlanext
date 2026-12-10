import { NextResponse } from "next/server";
import { extractPdfText } from "@/lib/pdf-import";
import { DocumentImportError, readDocumentUpload } from "@/lib/document-upload";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const file = await readDocumentUpload(req);
    const result = await extractPdfText(new Uint8Array(await file.arrayBuffer()));
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const known = e instanceof DocumentImportError;
    return NextResponse.json(
      { error: known ? e.message : "Der PDF-Import ist fehlgeschlagen. Bitte erneut versuchen." },
      { status: known ? e.status : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
