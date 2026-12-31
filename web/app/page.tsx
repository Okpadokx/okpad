import type { Metadata } from "next";
import LaunchApp from "@/components/LaunchApp";
import { isAppTab } from "@/lib/appTab";
import { shareCardsEnabled, shareMetadata, siteOgImageUrl, siteShareCopy, siteSharePath } from "@/lib/shareCard";
import { getFirstSnapshot } from "@/lib/snapshotCache";

export const dynamic = "force-dynamic";

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }): Promise<Metadata> {
  if (!shareCardsEnabled()) return {};
  const { tab } = await searchParams;
  const page = tab === "launch" ? "launch" : "home";
  const copy = siteShareCopy(page);
  return shareMetadata({
    title: page === "home" ? `${copy.kicker} on X Layer` : `${copy.title} | ${copy.kicker}`,
    description: copy.description,
    url: siteSharePath(page),
    image: siteOgImageUrl(page),
    alt: copy.title,
  });
}

export default async function HomePage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  // Links such as /?tab=launch open on that tab straight away instead of flashing Explore first.
  const { tab } = await searchParams;
  let initialSnapshot = null;
  try {
    initialSnapshot = await getFirstSnapshot("mainnet");
  } catch {
    initialSnapshot = null;
  }
  return <LaunchApp initialSnapshot={initialSnapshot} initialTab={isAppTab(tab) ? tab : "explore"} />;
}
