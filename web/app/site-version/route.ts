import { SITE_CONTRACTS_ID } from "@/lib/siteVersion";

export const dynamic = "force-dynamic";

/** Lets a tab that was left open find out that OKPad has moved to other contracts. */
export function GET() {
  return Response.json({ contracts: SITE_CONTRACTS_ID }, { headers: { "Cache-Control": "no-store" } });
}
