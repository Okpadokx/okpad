import { NextRequest } from "next/server";
import { WAR_CHESTS_ENABLED } from "@/lib/burnMapConfig";
import { getChest, getChests } from "@/lib/warChestServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" };
const SHORT = { "Cache-Control": "public, s-maxage=3, stale-while-revalidate=10", Vary: "Accept-Encoding" };
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const WHOLE = /^[1-9]\d{0,8}$/;

/** War chests, fullest first: ?coin=, ?opener= and ?page=, or one chest with ?id=. */
export async function GET(request: NextRequest) {
  if (!WAR_CHESTS_ENABLED) return new Response("Not found", { status: 404, headers: NO_STORE });
  const query = request.nextUrl.searchParams;
  const [id, coin, opener, page] = ["id", "coin", "opener", "page"].map((name) => query.get(name));
  if ((id && !WHOLE.test(id)) || (page && !WHOLE.test(page)) || (coin && !ADDRESS.test(coin)) || (opener && !ADDRESS.test(opener))) {
    return Response.json({ error: "Invalid request" }, { status: 400, headers: NO_STORE });
  }
  try {
    if (id) {
      const chest = await getChest(Number(id));
      return chest ? Response.json({ chest }, { headers: SHORT }) : Response.json({ chest: null }, { status: 404, headers: NO_STORE });
    }
    return Response.json(await getChests({ coin, opener, page: Number(page ?? 1) }), { headers: SHORT });
  } catch {
    return Response.json({ error: "War chests unavailable" }, { status: 502, headers: NO_STORE });
  }
}
