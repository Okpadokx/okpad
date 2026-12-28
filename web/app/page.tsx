import LaunchApp from "@/components/LaunchApp";
import { getLaunchSnapshot } from "@/lib/snapshotCache";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initialSnapshot = null;
  try {
    initialSnapshot = await getLaunchSnapshot("mainnet");
  } catch {
    initialSnapshot = null;
  }
  return <LaunchApp initialSnapshot={initialSnapshot} />;
}
