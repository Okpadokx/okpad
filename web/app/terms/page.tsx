import { localizedPath } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/LegalPage";

export async function generateMetadata(): Promise<Metadata> {
  return {
  alternates: { canonical: await localizedPath("/terms") },
  title: "Terms of Use · OKPad",
  description: "Terms for using OKPad, a non-custodial token launchpad interface on X Layer.",
  };
}

const sections: LegalSection[] = [
  {
    id: "interface",
    title: "The interface",
    paragraphs: [
      "OKPad (okpad.family) is a software interface for interacting with smart contracts deployed on X Layer. It lets you launch tokens into locked Uniswap V3 liquidity and trade them from your own wallet.",
      "OKPad is non-custodial. It does not hold your funds or private keys, and it never signs or sends a transaction for you. Every launch, trade, and claim is prepared in your browser and must be reviewed and approved in your wallet.",
    ],
  },
  {
    id: "eligibility",
    title: "Who can use OKPad",
    paragraphs: [
      "You may use OKPad only if you are legally allowed to do so where you live, and only where using blockchain applications is permitted. You are responsible for following the laws and tax rules that apply to you.",
    ],
  },
  {
    id: "risk",
    title: "Risk",
    bullets: [
      "Tokens shown on OKPad are created by third parties. OKPad does not review, endorse, or guarantee any token, and a listing is not a recommendation.",
      "Tokens can be volatile and can lose all of their value.",
      "Blockchain transactions are irreversible. A transaction that is confirmed on X Layer cannot be cancelled or refunded by OKPad.",
      "Smart contracts can contain bugs or behave unexpectedly, even after testing and review.",
    ],
  },
  {
    id: "no-advice",
    title: "No advice",
    paragraphs: [
      "Nothing on OKPad is financial, investment, legal, or tax advice. Market data, charts, and rankings are shown for information only and may be delayed or incomplete. Make your own decisions and do your own research.",
    ],
  },
  {
    id: "fees",
    title: "Fees",
    paragraphs: [
      "Launches and trades can include network gas fees paid to X Layer, Uniswap V3 pool fees, a launch fee, and protocol fees set by the smart contracts. The interface shows estimated amounts before you sign. The final amounts are whatever the contracts and network settle on-chain.",
    ],
  },
  {
    id: "wallet",
    title: "Your wallet",
    paragraphs: [
      "You are responsible for keeping your wallet, keys, and sign-in methods secure. OKPad cannot recover a lost wallet, reverse a transfer, or restore access to funds.",
    ],
  },
  {
    id: "content",
    title: "User content",
    paragraphs: [
      "Token names, images, descriptions, links, and comments are submitted by users. You are responsible for what you post. Do not post unlawful, misleading, infringing, or abusive content. OKPad may hide or remove content from the interface, but content recorded on-chain cannot be changed.",
    ],
  },
  {
    id: "acceptable-use",
    title: "Acceptable use",
    bullets: [
      "Do not use OKPad to break the law, launder money, or evade sanctions.",
      "Do not interfere with the interface, its servers, or the smart contracts, or try to access them in ways that are not intended.",
      "Do not impersonate others or use OKPad to deceive or defraud anyone.",
    ],
  },
  {
    id: "availability",
    title: "Availability",
    paragraphs: [
      "The interface is provided \"as is\" and \"as available\". It may be unavailable, slow, or show outdated information. The smart contracts on X Layer remain the source of truth, and you can interact with them directly without this interface.",
    ],
  },
  {
    id: "liability",
    title: "Limitation of liability",
    paragraphs: [
      "To the fullest extent permitted by law, OKPad and its contributors are not liable for any loss arising from your use of the interface, including lost funds, lost tokens, failed or mispriced transactions, or reliance on information shown on the site.",
    ],
  },
  {
    id: "open-source",
    title: "Open source",
    paragraphs: [
      "The OKPad code is published on GitHub under the MIT License. The license covers the code. The OKPad name and logo may not be used in a way that suggests endorsement.",
    ],
  },
  {
    id: "changes",
    title: "Changes and contact",
    paragraphs: [
      "These terms may be updated from time to time. The date at the top shows the latest version. Continued use of OKPad after a change means you accept the updated terms. Questions can be sent to OKPad on X at @okpadfamily.",
    ],
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Use"
      updated="December 29, 2026"
      intro="These terms apply when you use the OKPad website and interface. Please read them before launching or trading a token."
      sections={sections}
      other={{ label: "Privacy Policy", href: "/privacy" }}
    />
  );
}
