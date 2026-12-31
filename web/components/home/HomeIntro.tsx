"use client";

import { explorerAddressUrl, type ChainKey } from "@/lib/chains";
import { CREATOR_BPS, LP_LOCKER_ADDRESS, POOL_FEE } from "@/lib/config";
import { formatOkb } from "@/lib/format";
import { QUOTE_ASSETS } from "@/lib/quotes";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Short plain-English header above the feed: what the site is, the facts that matter, and a prominent launch button. */
export function HomeIntro({
  chainKey,
  launchFee,
  onLaunch,
}: {
  chainKey: ChainKey;
  launchFee: bigint | null;
  onLaunch: (() => void) | null;
}) {
  const { tx } = useLocale();
  return (
    <section
      aria-label={tx(en.home_HomeIntro.aboutOkpad)}
      className="flex items-center justify-between gap-3 border-b border-line pb-3 pt-1 sm:items-end sm:gap-6 sm:pb-6 sm:pt-4"
    >
      <div className="min-w-0">
        <h1 className="font-display text-[28px] font-bold leading-[1.02] tracking-[-0.04em] text-ink sm:text-[54px]"><T k="home_HomeIntro.dropItTradeIt" parts={{ t0: <em className="whitespace-nowrap font-serif-editorial text-[33px] font-normal italic tracking-[-0.01em] text-chrome sm:text-[62px]">Trade it.</em> }} /></h1>
        <p className="mt-2.5 hidden max-w-xl text-[15px] leading-relaxed text-mute sm:block"><T k="home_HomeIntro.launchAndTradeTokensOn" /></p>
        <dl className="mt-4 hidden flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-mute sm:flex">
          <div className="flex items-baseline gap-1">
            <dt className="sr-only"><T k="home_HomeIntro.liquidity" /></dt>
            <dd>
              <a
                className="font-semibold text-ink underline decoration-white/25 underline-offset-4 hover:decoration-white/70"
                href={explorerAddressUrl(chainKey, LP_LOCKER_ADDRESS)}
                target="_blank"
                rel="noopener noreferrer"
              ><T k="home_HomeIntro.lpLockedForever" /></a>
            </dd>
          </div>
          <div>
            <dt className="sr-only"><T k="home_HomeIntro.creatorsEarn" /></dt>
            <dd><T k="home_HomeIntro.ofFeeToCreators" vars={{ v0: CREATOR_BPS / 100, v1: POOL_FEE / 10_000 }} parts={{ t0: <strong className="font-semibold text-ink">{CREATOR_BPS / 100}%</strong> }} /></dd>
          </div>
          <div>
            <dt className="sr-only"><T k="home_HomeIntro.holderRewards" /></dt>
            <dd><T k="home_HomeIntro.optionalHolderRewards" parts={{ t0: <strong className="font-semibold text-ink">Optional</strong> }} /></dd>
          </div>
          <div>
            <dt className="sr-only"><T k="home_HomeIntro.pairs" /></dt>
            <dd><T k="home_HomeIntro.pairs2" vars={{ v0: QUOTE_ASSETS.length }} parts={{ t0: <strong className="font-semibold text-ink">{QUOTE_ASSETS.length}</strong> }} /></dd>
          </div>
          {launchFee !== null ? (
            <div>
              <dt className="sr-only"><T k="home_HomeIntro.launchFee" /></dt>
              <dd className="tabular"><T k="home_HomeIntro.okbLaunch" vars={{ v0: formatOkb(launchFee) }} parts={{ t0: <strong className="font-semibold text-ink">{formatOkb(launchFee)} OKB</strong> }} /></dd>
            </div>
          ) : null}
        </dl>
      </div>
      {onLaunch ? (
        <button
          type="button"
          onClick={onLaunch}
          className="btn-chrome h-10 shrink-0 whitespace-nowrap rounded-md px-3.5 font-display text-[13px] font-bold tracking-tight sm:h-12 sm:px-6 sm:text-[15px]"
        ><T k="home_HomeIntro.launchAToken" /></button>
      ) : null}
    </section>
  );
}
