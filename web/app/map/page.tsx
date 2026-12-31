import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BurnMapView } from "@/components/map/BurnMapView";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { BURN_MAP_ENABLED } from "@/lib/burnMapConfig";
import { getBurnMap } from "@/lib/burnMapServer";
import { APP_NAME } from "@/lib/config";
import { withDeadline } from "@/lib/deadline";
import { serverText } from "@/lib/i18n/server";

type Query = Promise<Record<string, string | string[] | undefined>>;

/** The page never waits longer than this for X Layer. The browser asks again by itself. */
const MAP_MS = 2_500;
const readMap = () => withDeadline(getBurnMap(), MAP_MS).then((map) => map.payload).catch(() => null);
const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

const title = `Burn Map | ${APP_NAME}`;
const description = "Take a tile for your coin. It buys the coin, burns it, and puts its logo on the map.";

export function generateMetadata(): Metadata {
  if (!BURN_MAP_ENABLED) return {};
  return {
    title,
    description,
    alternates: { canonical: "/map" },
    openGraph: { title, description, url: "/map", siteName: APP_NAME, type: "website", images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: title }] },
    twitter: { card: "summary_large_image", title, description, images: ["/og.jpg?v=151"] },
  };
}

export default async function MapPage({ searchParams }: { searchParams: Query }) {
  const { t } = await serverText();
  if (!BURN_MAP_ENABLED) notFound();
  const query = await searchParams;
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title={t("Burn Map")} />
      <BurnMapView initial={await readMap()} startTile={one(query.tile) || null} />
      <SiteFooter />
    </div>
  );
}
