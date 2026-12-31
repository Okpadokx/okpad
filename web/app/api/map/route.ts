import { NextRequest } from "next/server";
import { BURN_MAP_ENABLED } from "@/lib/burnMapConfig";
import { getBurnMap } from "@/lib/burnMapServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Everything on the Burn Map. With ?v= of the version a browser already has, an unchanged map costs a few bytes. */
export async function GET(request: NextRequest) {
  if (!BURN_MAP_ENABLED) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  try {
    const { payload } = await getBurnMap();
    const { version, now, readAt } = payload;
    const age = Math.max(0, Math.round((Date.now() - readAt) / 1000));
    const body = request.nextUrl.searchParams.get("v") === version ? { version, now, readAt, age, unchanged: true } : { ...payload, age };
    return Response.json(body, { headers: { "Cache-Control": "public, s-maxage=3, stale-while-revalidate=10", Vary: "Accept-Encoding" } });
  } catch {
    return Response.json({ error: "Map unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
