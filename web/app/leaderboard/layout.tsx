import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: `Leaderboard | ${APP_NAME}`,
  description: "The busiest tokens, creators and traders on OKPad over the last 24 hours.",
  alternates: { canonical: "/leaderboard" },
  openGraph: {
    title: `Leaderboard | ${APP_NAME}`,
    description: "The busiest tokens, creators and traders on OKPad over the last 24 hours.",
    url: "/leaderboard",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: `Leaderboard | ${APP_NAME}` }],
  },
  twitter: {
    card: "summary_large_image",
    title: `Leaderboard | ${APP_NAME}`,
    description: "The busiest tokens, creators and traders on OKPad over the last 24 hours.",
    images: ["/og.jpg?v=151"],
  },
};

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
