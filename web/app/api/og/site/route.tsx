import type { NextRequest } from "next/server";
import { drawSiteShareCard } from "@/lib/shareCardDraw";
import { isSiteSharePage, shareCardsEnabled, STATIC_OG_IMAGE } from "@/lib/shareCard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const page = request.nextUrl.searchParams.get("page");
  if (!shareCardsEnabled() || !isSiteSharePage(page)) {
    return Response.redirect(new URL(STATIC_OG_IMAGE, request.nextUrl.origin), 302);
  }
  try {
    return await drawSiteShareCard(page);
  } catch {
    return Response.redirect(new URL(STATIC_OG_IMAGE, request.nextUrl.origin), 302);
  }
}
