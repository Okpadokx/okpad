import { readSiteStatus } from "@/lib/siteControlStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

/** Public: the owner's site notice and pause switches. Small and cached, because every open page asks for it. */
export async function GET() {
  const status = await readSiteStatus();
  return Response.json(status, {
    headers: {
      "Cache-Control": status.known ? "public, max-age=0, s-maxage=10, stale-while-revalidate=10, stale-if-error=86400" : "public, max-age=0, s-maxage=5",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
