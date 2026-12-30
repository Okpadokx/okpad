import { localizedPath } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/LegalPage";

export async function generateMetadata(): Promise<Metadata> {
  return {
  alternates: { canonical: await localizedPath("/privacy") },
  title: "Privacy Policy · OKPad",
  description: "How OKPad, a non-custodial token launchpad interface on X Layer, handles information.",
  };
}

const sections: LegalSection[] = [
  {
    id: "summary",
    title: "Summary",
    paragraphs: [
      "OKPad does not require an account to browse, and it does not ask for your name, government ID, or payment card. Most information OKPad works with is either public on-chain data or settings stored only in your own browser.",
    ],
  },
  {
    id: "blockchain",
    title: "Public blockchain data",
    paragraphs: [
      "When you connect a wallet, the interface reads your public wallet address to show balances and prepare transactions. Launches, trades, claims, and transfers are recorded publicly on X Layer and can be seen by anyone. OKPad cannot delete or change on-chain data.",
    ],
  },
  {
    id: "sign-in",
    title: "Wallet and sign-in providers",
    paragraphs: [
      "OKPad uses Privy to offer sign-in with a browser wallet, email, a passkey, or X, and to create an embedded wallet for users who sign in without one. If you choose one of these options, Privy processes the related sign-in information under its own privacy policy. OKPad never receives your private keys.",
    ],
  },
  {
    id: "browser-storage",
    title: "Information stored in your browser",
    paragraphs: ["OKPad saves a few preferences in your browser's local storage so the interface remembers them:"],
    bullets: [
      "Your watchlist of tokens.",
      "Your wallet connection preference, such as the wallet you last used.",
      "A referrer address, if you arrived through a referral link, and your own referral code if you made one.",
      "A launch you started but did not finish, so you can pick it up again.",
      "Whether you prefer the grid or the list on the home page.",
      "Profile details you choose to save, such as a display name, bio, and social handles.",
      "This information stays on your device. You can remove it at any time by clearing site data for okpad.family in your browser.",
    ],
  },
  {
    id: "comments",
    title: "Comments",
    paragraphs: [
      "If you post a comment on a token page, you sign it with your wallet. The comment text, your public wallet address, and the token address are stored so other visitors can read the thread. Do not include personal information in comments.",
    ],
  },
  {
    id: "uploads",
    title: "Images, reports and referral codes",
    bullets: [
      "If you upload artwork for a token, the image is stored and anyone can see it. OKPad re-saves it and gives it a new address.",
      "If you report a token, the report is stored with a scrambled code made from your IP address, used only to limit repeat reports. The IP address itself is not saved with the report.",
      "If you choose a custom referral code, the code and your public wallet address are stored so the code can be looked up. Referrals are not active yet.",
    ],
  },
  {
    id: "technical",
    title: "Technical data",
    paragraphs: [
      "Like most websites, the hosting and network providers that serve OKPad may process technical data such as IP address, browser type, and request times to deliver the site and protect it from abuse. When the interface reads balances or prices, your browser or the OKPad servers send requests to X Layer RPC providers, which receive those requests.",
    ],
  },
  {
    id: "third-parties",
    title: "Third-party links",
    paragraphs: [
      "OKPad links to third-party sites such as X, GitHub, and the X Layer block explorer. Those sites have their own privacy policies, and OKPad is not responsible for their practices.",
    ],
  },
  {
    id: "sharing",
    title: "Sharing",
    paragraphs: [
      "OKPad does not sell personal information. Information is shared only with the service providers needed to run the interface, as described above, or when required by law.",
    ],
  },
  {
    id: "changes",
    title: "Changes and contact",
    paragraphs: [
      "This policy may be updated from time to time. The date at the top shows the latest version. Questions can be sent to OKPad on X at @okpadfamily.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      updated="December 29, 2026"
      intro="This policy explains what information OKPad handles when you use okpad.family, and what stays on your device."
      sections={sections}
      other={{ label: "Terms of Use", href: "/terms" }}
    />
  );
}
