import { translateText } from "@/lib/i18n/messages";
import { requestLocale } from "@/lib/i18n/server";
import { localizedPath, serverText } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/LegalPage";
import { en } from "@/messages/en";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
  alternates: { canonical: await localizedPath("/terms") },
  title: translateText(locale, "Terms of Use · OKPad"),
  description: translateText(locale, "Terms for using OKPad, a non-custodial token launchpad interface on X Layer."),
  };
}

const sections: LegalSection[] = [
  {
    id: "interface",
    title: en.terms_page.theInterface,
    paragraphs: [
      en.terms_page.okpadOkpadFamilyIsA,
      en.terms_page.okpadIsNonCustodialIt,
    ],
  },
  {
    id: "eligibility",
    title: en.terms_page.whoCanUseOkpad,
    paragraphs: [
      "You may use OKPad only if you are legally allowed to do so where you live, and only where using blockchain applications is permitted. You are responsible for following the laws and tax rules that apply to you.",
    ],
  },
  {
    id: "risk",
    title: en.terms_page.risk,
    bullets: [
      en.terms_page.tokensShownOnOkpadAre,
      en.terms_page.tokensCanBeVolatileAnd,
      en.terms_page.blockchainTransactionsAreIrreversibleA,
      en.terms_page.smartContractsCanContainBugs,
    ],
  },
  {
    id: "no-advice",
    title: en.terms_page.noAdvice,
    paragraphs: [
      en.terms_page.nothingOnOkpadIsFinancial,
    ],
  },
  {
    id: "fees",
    title: en.terms_page.fees,
    paragraphs: [
      en.terms_page.launchesAndTradesCanInclude,
    ],
  },
  {
    id: "wallet",
    title: en.terms_page.yourWallet,
    paragraphs: [
      en.terms_page.youAreResponsibleForKeeping,
    ],
  },
  {
    id: "content",
    title: en.terms_page.userContent,
    paragraphs: [
      en.terms_page.tokenNamesImagesDescriptionsLinks,
    ],
  },
  {
    id: "acceptable-use",
    title: en.terms_page.acceptableUse,
    bullets: [
      en.terms_page.doNotUseOkpadTo,
      en.terms_page.doNotInterfereWithThe,
      en.terms_page.doNotImpersonateOthersOr,
    ],
  },
  {
    id: "availability",
    title: en.terms_page.availability,
    paragraphs: [
      en.terms_page.theInterfaceIsProvidedAs,
    ],
  },
  {
    id: "liability",
    title: en.terms_page.limitationOfLiability,
    paragraphs: [
      en.terms_page.toTheFullestExtentPermitted,
    ],
  },
  {
    id: "open-source",
    title: en.terms_page.openSource,
    paragraphs: [
      en.terms_page.theOkpadCodeIsPublished,
    ],
  },
  {
    id: "changes",
    title: en.privacy_page.changesAndContact,
    paragraphs: [
      en.terms_page.theseTermsMayBeUpdated,
    ],
  },
];

export default async function TermsPage() {
  const { tx } = await serverText();
  return (
    <LegalPage
      title={tx(en.privacy_page.termsOfUse)}
      updated={tx(en.privacy_page.december292026)}
      intro={tx(en.terms_page.theseTermsApplyWhenYou)}
      sections={sections}
      other={{ label: en.privacy_page.privacyPolicy, href: "/privacy" }}
    />
  );
}
