import { NextRequest, NextResponse } from "next/server";
import { parseTokenImagePath } from "@/lib/tokenImage";
import { getTokenImageStore, tokenImageLocalDir, tokenImageUploadsEnabled } from "@/lib/tokenImageStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NOT_FOUND = { status: 404, headers: { "Cache-Control": "no-store" } };

/** Serves a locally stored token image. Production Blob URLs are loaded from the Blob host instead. */
export async function GET(_request: NextRequest, context: { params: Promise<{ file: string }> }) {
  if (!tokenImageUploadsEnabled() || !tokenImageLocalDir()) return new NextResponse("Not found", NOT_FOUND);
  const { file } = await context.params;
  const pathname = "token-images/" + file;
  if (!parseTokenImagePath(pathname)) return new NextResponse("Not found", NOT_FOUND);
  const stored = await getTokenImageStore()?.get(pathname);
  if (!stored) return new NextResponse("Not found", NOT_FOUND);
  return new NextResponse(Buffer.from(stored.bytes), {
    status: 200,
    headers: {
      "Content-Type": stored.contentType,
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
