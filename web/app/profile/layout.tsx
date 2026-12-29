import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: `Profile | ${APP_NAME}`,
  description: "View launched tokens, balances, creator fees, and trading activity for any wallet on OKPad.",
  alternates: { canonical: "/profile" },
  openGraph: {
    title: `Profile | ${APP_NAME}`,
    description: "View launched tokens, balances, creator fees, and trading activity for any wallet on OKPad.",
    url: "/profile",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: `Profile | ${APP_NAME}` }],
  },
  twitter: {
    card: "summary_large_image",
    title: `Profile | ${APP_NAME}`,
    description: "View launched tokens, balances, creator fees, and trading activity for any wallet on OKPad.",
    images: ["/og.jpg?v=151"],
  },
};

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
