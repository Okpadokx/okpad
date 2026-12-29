import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";
import "./docs.css";

export const metadata: Metadata = {
  title: `Docs | ${APP_NAME}`,
  description: "Protocol documentation, verified X Layer Mainnet contracts, fee splits, and builder guides for OKPad.",
  alternates: { canonical: "/docs" },
  openGraph: {
    title: `Docs | ${APP_NAME}`,
    description: "Protocol documentation, verified X Layer Mainnet contracts, fee splits, and builder guides for OKPad.",
    url: "/docs",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: `Docs | ${APP_NAME}` }],
  },
  twitter: {
    card: "summary_large_image",
    title: `Docs | ${APP_NAME}`,
    description: "Protocol documentation, verified X Layer Mainnet contracts, fee splits, and builder guides for OKPad.",
    images: ["/og.jpg?v=151"],
  },
};

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
