import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";
import { shareCardsEnabled, shareMetadata, siteOgImageUrl, siteShareCopy } from "@/lib/shareCard";
import "./docs.css";

const docsDescription = "How to launch a token on OKPad, what it costs, how creators and holders earn, and the risks.";

export function generateMetadata(): Metadata {
  if (!shareCardsEnabled()) {
    return {
      title: `Docs | ${APP_NAME}`,
      description: docsDescription,
      alternates: { canonical: "/docs" },
      openGraph: {
        title: `Docs | ${APP_NAME}`,
        description: docsDescription,
        url: "/docs",
        siteName: APP_NAME,
        type: "website",
        images: [{ url: "/og.jpg?v=151", width: 1200, height: 630, type: "image/jpeg", alt: `Docs | ${APP_NAME}` }],
      },
      twitter: {
        card: "summary_large_image",
        title: `Docs | ${APP_NAME}`,
        description: docsDescription,
        images: ["/og.jpg?v=151"],
      },
    };
  }
  const copy = siteShareCopy("docs");
  return shareMetadata({
    title: `Docs | ${APP_NAME}`,
    description: copy.description,
    url: "/docs",
    image: siteOgImageUrl("docs"),
    alt: `Docs | ${APP_NAME}`,
  });
}

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
