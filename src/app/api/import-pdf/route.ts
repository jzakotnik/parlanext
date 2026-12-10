import { NextResponse } from "next/server";
import { extractPdfText, PdfImportError, readPdfUpload } from "@/lib/pdf-import";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const result = await extractPdfText(await readPdfUpload(req));
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const known = e instanceof PdfImportError;
    return NextResponse.json(
      { error: known ? e.message : "Der PDF-Import ist fehlgeschlagen. Bitte erneut versuchen." },
      { status: known ? e.status : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
