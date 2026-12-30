"use client";

import Link from "@/components/LocaleLink";
import { ghostButton, pageTitle, primaryButton } from "@/components/earn/styles";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export function NoProfile({ invalid, onConnect }: { invalid: boolean; onConnect: () => void }) {
  const { tx } = useLocale();
  return (
    <section className="py-6 sm:py-10">
      <h1 className={pageTitle}>{invalid ? tx(en.profile_address_notfound.thisIsnTAWallet) : tx(en.profile_NoProfile.yourProfile)}</h1>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-mute">
        {invalid
          ? tx(en.profile_NoProfile.checkThatTheWholeAddress)
          : tx(en.profile_NoProfile.connectYourWalletToSee)}
      </p>
      {invalid ? (
        <Link href="/" className={ghostButton + " mt-5 w-full sm:w-auto"}><T k="TokenView.backToExplore" /></Link>
      ) : (
        <button type="button" onClick={onConnect} data-testid="profile-connect" className={primaryButton + " mt-5 w-full sm:w-auto sm:px-7"}><T k="OwnerModerationPanel.connectWallet" /></button>
      )}
    </section>
  );
}
