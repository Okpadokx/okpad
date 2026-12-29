import LaunchApp from "@/components/LaunchApp";
import { isAppTab } from "@/lib/appTab";
import { getLaunchSnapshot } from "@/lib/snapshotCache";

export const dynamic = "force-dynamic";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  // Links such as /?tab=launch open on that tab straight away instead of flashing Explore first.
  const { tab } = await searchParams;
  let initialSnapshot = null;
  try {
    initialSnapshot = await getLaunchSnapshot("mainnet");
  } catch {
    initialSnapshot = null;
  }
  return <LaunchApp initialSnapshot={initialSnapshot} initialTab={isAppTab(tab) ? tab : "explore"} />;
}
