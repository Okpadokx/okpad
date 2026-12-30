import { localizedPath } from "@/lib/i18n/server";
import type { Metadata } from "next";

export async function generateMetadata({ params }: { params: Promise<{ address: string }> }): Promise<Metadata> {
  const { address } = await params;
  const raw = typeof address === "string" ? address.trim() : "";
  return {
    alternates: {
      canonical: await localizedPath(/^0x[a-fA-F0-9]{40}$/.test(raw) ? `/profile/${raw}` : "/profile"),
    },
  };
}

export default function ProfileAddressLayout({ children }: { children: React.ReactNode }) {
  return children;
}
