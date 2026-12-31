import { translateText } from "@/lib/i18n/messages";
import { requestLocale } from "@/lib/i18n/server";
import { localizedPath, serverText } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/LegalPage";
import { en } from "@/messages/en";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
  alternates: { canonical: await localizedPath("/privacy") },
  title: translateText(locale, "Privacy Policy · OKPad"),
  description: translateText(locale, "How OKPad, a non-custodial token launchpad interface on X Layer, handles information."),
  };
}

const sections: LegalSection[] = [
  {
    id: "summary",
    title: en.privacy_page.summary,
    paragraphs: [
      en.privacy_page.okpadDoesNotRequireAn,
    ],
  },
  {
    id: "blockchain",
    title: en.runtime.publicBlockchainData,
    paragraphs: [
      en.privacy_page.whenYouConnectAWallet,
    ],
  },
  {
    id: "sign-in",
    title: en.privacy_page.walletAndSignInProviders,
    paragraphs: [
      en.privacy_page.okpadUsesPrivyToOffer,
    ],
  },
  {
    id: "browser-storage",
    title: en.privacy_page.informationStoredInYourBrowser,
    paragraphs: [en.privacy_page.okpadSavesAFewPreferences],
    bullets: [
      en.privacy_page.yourWatchlistOfTokens,
      en.privacy_page.yourWalletConnectionPreferenceSuch,
      en.privacy_page.aReferrerAddressIfYou,
      en.privacy_page.aLaunchYouStartedBut,
      en.runtime.gridOrTheListPreference,
      en.privacy_page.profileDetailsYouChooseTo,
      en.privacy_page.thisInformationStaysOnYour,
    ],
  },
  {
    id: "comments",
    title: en.privacy_page.comments,
    paragraphs: [
      en.privacy_page.ifYouPostAComment,
    ],
  },
  {
    id: "uploads",
    title: en.privacy_page.imagesReportsAndReferralCodes,
    bullets: [
      en.privacy_page.ifYouUploadArtworkFor,
      en.privacy_page.ifYouReportAToken,
      en.privacy_page.ifYouChooseACustom,
    ],
  },
  {
    id: "technical",
    title: en.privacy_page.technicalData,
    paragraphs: [
      en.privacy_page.likeMostWebsitesTheHosting,
    ],
  },
  {
    id: "third-parties",
    title: en.privacy_page.thirdPartyLinks,
    paragraphs: [
      en.runtime.okpadLinksToThirdPartySites,
    ],
  },
  {
    id: "sharing",
    title: en.privacy_page.sharing,
    paragraphs: [
      en.privacy_page.okpadDoesNotSellPersonal,
    ],
  },
  {
    id: "changes",
    title: en.privacy_page.changesAndContact,
    paragraphs: [
      en.privacy_page.thisPolicyMayBeUpdated,
    ],
  },
];

export default async function PrivacyPage() {
  const { tx } = await serverText();
  return (
    <LegalPage
      title={tx(en.privacy_page.privacyPolicy)}
      updated={tx(en.privacy_page.december292026)}
      intro={tx(en.privacy_page.thisPolicyExplainsWhatInformation)}
      sections={sections}
      other={{ label: en.privacy_page.termsOfUse, href: "/terms" }}
    />
  );
}
