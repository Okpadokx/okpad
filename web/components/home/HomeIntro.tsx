import { CREATOR_BPS, LP_LOCKER_ADDRESS, POOL_FEE } from "@/lib/config";
import { explorerAddressUrl, type ChainKey } from "@/lib/chains";
import { formatOkb } from "@/lib/format";
import { QUOTE_ASSETS } from "@/lib/quotes";

/** What OKPad is, in one line and four facts that can be checked on chain or in the pair list. */
export function HomeIntro({
  chainKey,
  launchFee,
  onLaunch,
}: {
  chainKey: ChainKey;
  /** Read from the factory. Null hides the fact instead of guessing. */
  launchFee: bigint | null;
  /** Null leaves the button out. */
  onLaunch: (() => void) | null;
}) {
  return (
    <section className="grid gap-x-8 gap-y-4 pb-1 pt-2 sm:pt-4 md:grid-cols-[1fr_auto] md:items-end">
      <div className="min-w-0">
        <h1 className="font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]">
          Launch and trade tokens on X Layer
        </h1>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px] sm:flex sm:flex-wrap sm:gap-x-0 sm:divide-x sm:divide-white/10">
          <Fact term="Liquidity">
            <a
              className="underline decoration-white/20 underline-offset-4 hover:decoration-white/60"
              href={explorerAddressUrl(chainKey, LP_LOCKER_ADDRESS)}
              target="_blank"
              rel="noopener noreferrer"
            >
              LP locked forever
            </a>
          </Fact>
          <Fact term="Creators earn">
            {CREATOR_BPS / 100}% of the {POOL_FEE / 10_000}% pool fee
          </Fact>
          <Fact term="Pairs">{QUOTE_ASSETS.length}, including wrapped stocks</Fact>
          {launchFee !== null ? <Fact term="Launch fee">{formatOkb(launchFee)} OKB</Fact> : null}
        </dl>
      </div>
      {onLaunch ? <button
        type="button"
        onClick={onLaunch}
        className="h-11 rounded-lg bg-cta px-5 text-sm font-semibold text-cta-ink hover:bg-cta-hover md:h-10"
      >
        Launch a token
      </button> : null}
    </section>
  );
}

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 sm:px-4 sm:first:pl-0">
      <dt className="text-xs text-mute">{term}</dt>
      <dd className="mt-0.5 text-ink">{children}</dd>
    </div>
  );
}
