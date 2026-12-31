import type { Metadata } from "next";
import { getAddress } from "viem";
import { APP_NAME } from "@/lib/config";
import { pillAddr } from "@/lib/format";
import { addressFromPath } from "@/lib/tokenLookup";
import { localizedPath } from "@/lib/i18n/server";

export async function generateMetadata({ params }: { params: Promise<{ address: string }> }): Promise<Metadata> {
  const address = addressFromPath((await params).address);
  // The page itself answers with a 404 for these.
  if (!address) return { title: `Profile not found | ${APP_NAME}` };
  const title = `${pillAddr(getAddress(address))} | ${APP_NAME}`;
  const description = `Tokens launched, holdings and creator fees of this wallet on ${APP_NAME}.`;
  const url = await localizedPath(`/profile/${getAddress(address)}`);
  const images = [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: title }];
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: APP_NAME, type: "website", images },
    twitter: { card: "summary_large_image", title, description, images: images.map((i) => i.url) },
  };
}

export default function ProfileAddressLayout({ children }: { children: React.ReactNode }) {
  return children;
}
