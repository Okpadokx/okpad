import { TokenView } from "@/components/TokenView";
import { getTokenSnapshot } from "@/lib/snapshotCache";

export const dynamic = "force-dynamic";

export default async function TokenAddressPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const raw = typeof address === "string" ? decodeURIComponent(address) : "";
  let initialSnapshot = null;
  if (/^0x[a-fA-F0-9]{40}$/i.test(raw)) {
    try {
      initialSnapshot = await getTokenSnapshot("mainnet", raw);
    } catch {
      initialSnapshot = null;
    }
  }
  return <TokenView rawAddress={raw} initialSnapshot={initialSnapshot} />;
}
