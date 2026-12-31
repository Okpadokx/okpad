import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";
import "./docs.css";

export const metadata: Metadata = {
  title: `Docs | ${APP_NAME}`,
  description: "How to launch a token on OKPad, what it costs, how creators and holders earn, and the risks.",
  alternates: { canonical: "/docs" },
  openGraph: {
    title: `Docs | ${APP_NAME}`,
    description: "How to launch a token on OKPad, what it costs, how creators and holders earn, and the risks.",
    url: "/docs",
    siteName: APP_NAME,
    type: "website",
    images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: `Docs | ${APP_NAME}` }],
  },
  twitter: {
    card: "summary_large_image",
    title: `Docs | ${APP_NAME}`,
    description: "How to launch a token on OKPad, what it costs, how creators and holders earn, and the risks.",
    images: ["/og.jpg?v=151"],
  },
};

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to the page
      </a>
      {children}
    </>
  );
}
