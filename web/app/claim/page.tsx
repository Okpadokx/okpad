import type { Metadata } from "next";
import LaunchApp from "@/components/LaunchApp";
import { APP_NAME } from "@/lib/config";
import { getFirstSnapshot } from "@/lib/snapshotCache";

export const dynamic = "force-dynamic";

const title = `Claim | ${APP_NAME}`;
const description = "Connect a wallet and claim the fee share waiting for you.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/claim" },
  openGraph: { title, description, url: "/claim" },
  twitter: { title, description },
};

export default async function ClaimPage() {
  let initialSnapshot = null;
  try {
    initialSnapshot = await getFirstSnapshot("mainnet");
  } catch {
    initialSnapshot = null;
  }
  return <LaunchApp initialSnapshot={initialSnapshot} initialTab="earn" />;
}
