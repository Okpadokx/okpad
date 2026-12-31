import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChestsView } from "@/components/map/chests/ChestsView";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { WAR_CHESTS_ENABLED } from "@/lib/burnMapConfig";
import { APP_NAME } from "@/lib/config";
import { withDeadline } from "@/lib/deadline";
import { getChests } from "@/lib/warChestServer";
import { serverText } from "@/lib/i18n/server";

type Query = Promise<Record<string, string | string[] | undefined>>;

const LIST_MS = 2_500;
const title = `War chests | ${APP_NAME}`;
const description = "A war chest holds OKB for one coin. Its commander signs orders that spend it on Burn Map tiles.";

export function generateMetadata(): Metadata {
  if (!WAR_CHESTS_ENABLED) return {};
  return {
    title,
    description,
    alternates: { canonical: "/map/chests" },
    openGraph: { title, description, url: "/map/chests", siteName: APP_NAME, type: "website", images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: title }] },
    twitter: { card: "summary_large_image", title, description, images: ["/og.jpg?v=151"] },
  };
}

export default async function WarChestsPage({ searchParams }: { searchParams: Query }) {
  const { t } = await serverText();
  if (!WAR_CHESTS_ENABLED) notFound();
  const { chest } = await searchParams;
  const start = typeof chest === "string" && /^[1-9]\d{0,8}$/.test(chest) ? Number(chest) : null;
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SiteHeader title={t("War chests")} />
      <ChestsView initial={await withDeadline(getChests({}), LIST_MS).catch(() => null)} startChest={start} />
      <SiteFooter />
    </div>
  );
}
