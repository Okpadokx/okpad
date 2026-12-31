import { pageTitle, primaryButton } from "@/components/earn/styles";
import { CREATOR_BPS, POOL_FEE } from "@/lib/config";
import { T } from "@/components/T";

/** Shown without a wallet: one action, and the two ways to earn. */
export function EarnIntro({ onConnect }: { onConnect: () => void }) {
  return (
    <div className="pb-8 pt-2 sm:pt-4" data-testid="earn-intro">
      <h1 className={pageTitle}><T k="earn_EarnIntro.getPaidWhenYourToken" /></h1>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-mute"><T k="earn_EarnIntro.everyTradePaysAFee" vars={{ v0: POOL_FEE / 10_000, v1: CREATOR_BPS / 100 }} /></p>
      <button type="button" data-testid="earn-connect" onClick={onConnect} className={primaryButton + " mt-5 w-full sm:w-auto sm:px-7"}><T k="OwnerModerationPanel.connectWallet" /></button>
      <dl className="mt-10 grid gap-x-12 gap-y-6 border-t border-line pt-6 sm:grid-cols-2">
        <div>
          <dt className="font-display text-sm font-semibold text-ink"><T k="earn_EarnIntro.ifYouLaunchedAToken" /></dt>
          <dd className="mt-1.5 max-w-md text-sm leading-relaxed text-mute"><T k="earn_EarnIntro.feesBuildUpInThe" /></dd>
        </div>
        <div>
          <dt className="font-display text-sm font-semibold text-ink"><T k="earn_EarnIntro.ifYouHoldAToken" /></dt>
          <dd className="mt-1.5 max-w-md text-sm leading-relaxed text-mute"><T k="earn_EarnIntro.someCreatorsGiveTheirFees" /></dd>
        </div>
      </dl>
    </div>
  );
}
