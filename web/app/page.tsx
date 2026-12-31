import type { Metadata } from "next";
import LaunchApp from "@/components/LaunchApp";
import { appTabFromQuery, tabHref, tabTitle } from "@/lib/appTab";
import { APP_NAME } from "@/lib/config";
import { getFirstSnapshot } from "@/lib/snapshotCache";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tab?: string | string[] }> };

/** Tabs are pages of their own in a bookmark or a shared link, so each has its own title. */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { tab } = await searchParams;
  const resolved = appTabFromQuery(tab);
  if (!resolved || resolved === "explore") return {};
  const title = tabTitle(resolved);
  const images = [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: title }];
  return {
    title,
    openGraph: { title, url: resolved === "earn" ? "/claim" : tabHref(resolved), siteName: APP_NAME, type: "website", images },
    twitter: { card: "summary_large_image", title, images: images.map((i) => i.url) },
  };
}

export default async function HomePage({ searchParams }: Props) {
  // Links such as /?tab=launch open on that tab straight away instead of flashing Explore first.
  const { tab } = await searchParams;
  let initialSnapshot = null;
  try {
    initialSnapshot = await getFirstSnapshot("mainnet");
  } catch {
    initialSnapshot = null;
  }
  return <LaunchApp initialSnapshot={initialSnapshot} initialTab={appTabFromQuery(tab) ?? "explore"} />;
}
