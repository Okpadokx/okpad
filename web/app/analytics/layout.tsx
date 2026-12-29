import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";

export const metadata: Metadata = {
  title: "Analytics | " + APP_NAME,
  description: "Live protocol revenue, trading volume, fee splits, and buyback burns on OKPad on X Layer.",
  alternates: { canonical: "/analytics" },
  openGraph: {
    title: "Analytics | " + APP_NAME,
    description: "Live protocol revenue, trading volume, fee splits, and buyback burns on OKPad on X Layer.",
    url: "/analytics",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: "Analytics | " + APP_NAME }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Analytics | " + APP_NAME,
    description: "Live protocol revenue, trading volume, fee splits, and buyback burns on OKPad on X Layer.",
    images: ["/og.jpg?v=151"],
  },
};

export default function AnalyticsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
