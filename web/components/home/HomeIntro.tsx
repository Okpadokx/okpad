import { explorerAddressUrl, type ChainKey } from "@/lib/chains";
import { CREATOR_BPS, LP_LOCKER_ADDRESS, POOL_FEE } from "@/lib/config";
import { formatOkb } from "@/lib/format";
import { QUOTE_ASSETS } from "@/lib/quotes";

/** Short plain-English header above the feed: what the site is, the four facts that matter, and the launch button. */
export function HomeIntro({
  chainKey,
  launchFee,
  onLaunch,
}: {
  chainKey: ChainKey;
  launchFee: bigint | null;
  onLaunch: (() => void) | null;
}) {
  return (
    <section
      aria-label="About OKPad"
      className="grid gap-5 border-b border-line pb-6 pt-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end md:pb-7 md:pt-4"
    >
      <div className="min-w-0">
        <h1 className="font-display text-[32px] font-extrabold leading-[1.03] tracking-[-0.03em] text-ink sm:text-[46px]">
          Launch coins. <span className="text-cta">Pair them with stocks.</span>
        </h1>
        <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-mute">
          {QUOTE_ASSETS.length} trading pairs on X Layer, including wrapped NVDA, TSLA, and GME. Liquidity locks permanently on launch.
        </p>
        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4 text-[13px] sm:flex sm:flex-wrap sm:gap-x-0 sm:divide-x sm:divide-white/10">
          <Fact term="Liquidity">
            <a
              className="font-semibold underline decoration-white/25 underline-offset-4 hover:decoration-cta"
              href={explorerAddressUrl(chainKey, LP_LOCKER_ADDRESS)}
              target="_blank"
              rel="noopener noreferrer"
            >
              LP locked forever
            </a>
          </Fact>
          <Fact term="Creators earn">
            <span className="font-semibold">{CREATOR_BPS / 100}%</span> of the {POOL_FEE / 10_000}% pool fee
          </Fact>
          <Fact term="Pairs">
            <span className="font-semibold">{QUOTE_ASSETS.length}</span>, including wrapped stocks
          </Fact>
          {launchFee !== null ? (
            <Fact term="Launch fee">
              <span className="tabular font-semibold">{formatOkb(launchFee)} OKB</span>
            </Fact>
          ) : null}
        </dl>
      </div>
      {onLaunch ? (
        <button
          type="button"
          onClick={onLaunch}
          className="h-12 shrink-0 rounded-lg bg-cta px-6 font-display text-[15px] font-bold tracking-tight text-cta-ink hover:bg-cta-hover"
        >
          Launch a token →
        </button>
      ) : null}
    </section>
  );
}

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 sm:px-5 sm:first:pl-0">
      <dt className="font-mono text-[11px] uppercase tracking-[0.09em] text-mute">{term}</dt>
      <dd className="mt-0.5 text-ink">{children}</dd>
    </div>
  );
}
