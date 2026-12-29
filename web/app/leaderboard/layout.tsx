import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: `Leaderboard | ${APP_NAME}`,
  description: "Top launched tokens, creators, and traders on OKPad on X Layer Mainnet.",
  alternates: { canonical: "/leaderboard" },
  openGraph: {
    title: `Leaderboard | ${APP_NAME}`,
    description: "Top launched tokens, creators, and traders on OKPad on X Layer Mainnet.",
    url: "/leaderboard",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: `Leaderboard | ${APP_NAME}` }],
  },
  twitter: {
    card: "summary_large_image",
    title: `Leaderboard | ${APP_NAME}`,
    description: "Top launched tokens, creators, and traders on OKPad on X Layer Mainnet.",
    images: ["/og.jpg?v=151"],
  },
};

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
