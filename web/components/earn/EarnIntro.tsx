import { pageTitle, primaryButton } from "@/components/earn/styles";
import { CREATOR_BPS, POOL_FEE } from "@/lib/config";
import { T } from "@/components/T";
import { v } from "@/lib/i18n/text";

/** Shown without a wallet: one action, and the two ways to earn. */
export function EarnIntro({ onConnect }: { onConnect: () => void }) {
  return (
    <div className="pb-8 pt-2 sm:pt-4" data-testid="earn-intro">
      <h1 className={pageTitle}><T>Get paid when your token trades</T></h1>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-mute">
        <T>Every trade pays a {v(POOL_FEE / 10_000)}% fee, and {v(CREATOR_BPS / 100)}% of it goes to the token&apos;s creator. Connect your
        wallet to see what is waiting for you.</T>
      </p>
      <button type="button" data-testid="earn-connect" onClick={onConnect} className={primaryButton + " mt-5 w-full sm:w-auto sm:px-7"}>
        <T>Connect wallet</T>
      </button>
      <dl className="mt-10 grid gap-x-12 gap-y-6 border-t border-line pt-6 sm:grid-cols-2">
        <div>
          <dt className="font-display text-sm font-semibold text-ink"><T>If you launched a token</T></dt>
          <dd className="mt-1.5 max-w-md text-sm leading-relaxed text-mute">
            <T>Fees build up in the pool in the coin your token is paired with. Collect them, then claim them to your wallet whenever you like.</T>
          </dd>
        </div>
        <div>
          <dt className="font-display text-sm font-semibold text-ink"><T>If you hold a token</T></dt>
          <dd className="mt-1.5 max-w-md text-sm leading-relaxed text-mute">
            <T>Some creators give their fees to holders. You earn just by holding, with no staking. Selling everything before a payout round ends gives up that round.</T>
          </dd>
        </div>
      </dl>
    </div>
  );
}
