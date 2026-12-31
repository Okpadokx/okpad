import { pageTitle, primaryButton } from "@/components/earn/styles";
import { CREATOR_BPS, POOL_FEE } from "@/lib/config";

/** Shown without a wallet: one action, and the two ways to earn. */
export function EarnIntro({ onConnect }: { onConnect: () => void }) {
  return (
    <div className="pb-8 pt-2 sm:pt-4" data-testid="earn-intro">
      <h1 className={pageTitle}>Get paid when your token trades</h1>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-mute">
        Every trade pays a {POOL_FEE / 10_000}% fee, and {CREATOR_BPS / 100}% of it goes to the token&apos;s creator. Connect your
        wallet to see what is waiting for you.
      </p>
      <button type="button" data-testid="earn-connect" onClick={onConnect} className={primaryButton + " mt-5 w-full sm:w-auto sm:px-7"}>
        Connect wallet
      </button>
      <dl className="mt-10 grid gap-x-12 gap-y-6 border-t border-line pt-6 sm:grid-cols-2">
        <div>
          <dt className="font-display text-sm font-semibold text-ink">If you launched a token</dt>
          <dd className="mt-1.5 max-w-md text-sm leading-relaxed text-mute">
            Fees build up in the pool in the coin your token is paired with. Collect them, then claim them to your wallet whenever you like.
          </dd>
        </div>
        <div>
          <dt className="font-display text-sm font-semibold text-ink">If you hold a token</dt>
          <dd className="mt-1.5 max-w-md text-sm leading-relaxed text-mute">
            Some creators give their fees to holders. You earn just by holding, with no staking. Selling everything before a payout round ends gives up that round.
          </dd>
        </div>
      </dl>
    </div>
  );
}
