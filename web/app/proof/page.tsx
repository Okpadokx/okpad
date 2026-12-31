import type { Metadata } from "next";
import { ProofView } from "@/components/proof/ProofView";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { BURN_MAP_ENABLED } from "@/lib/burnMapConfig";
import { getBurnMap } from "@/lib/burnMapServer";
import { APP_NAME } from "@/lib/config";
import { withDeadline } from "@/lib/deadline";
import { getMetrics } from "@/lib/metrics/service";

export const dynamic = "force-dynamic";

const title = `Proof | ${APP_NAME}`;
const description = "Buybacks, burns, holder payouts and fees on X Layer, each tied to a contract read or a transaction.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/proof" },
};

export default async function ProofPage() {
  const [metrics, map] = await Promise.all([
    getMetrics("mainnet").catch(() => null),
    BURN_MAP_ENABLED ? withDeadline(getBurnMap(), 2_500).then((row) => row.payload).catch(() => null) : Promise.resolve(null),
  ]);

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title="Proof" />
      <ProofView metrics={metrics} map={map} mapEnabled={BURN_MAP_ENABLED} />
      <SiteFooter />
    </div>
  );
}
