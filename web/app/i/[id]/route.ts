import { NextRequest, NextResponse } from "next/server";
import { artworkUploadsEnabled, getArtworkStore, ID_PATTERN, isArtworkBlocked, loadArtwork } from "@/lib/artwork";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Serves an uploaded token image from the artwork store. The URL is short so it fits on chain cheaply. */
export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const token = artworkUploadsEnabled();
  if (!token || !ID_PATTERN.test(id)) return new NextResponse("Not found", { status: 404 });
  try {
    const store = getArtworkStore()!;
    if (await isArtworkBlocked(store, id)) {
      return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    const image = await loadArtwork(store, id);
    if (!image) return new NextResponse("Not found", { status: 404 });
    return new NextResponse(image.stream, {
      status: 200,
      headers: {
        "Content-Type": image.contentType,
        "Cache-Control": "public, max-age=3600, s-maxage=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
