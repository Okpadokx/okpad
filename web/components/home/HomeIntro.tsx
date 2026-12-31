import { explorerAddressUrl, type ChainKey } from "@/lib/chains";
import { CREATOR_BPS, LP_LOCKER_ADDRESS, POOL_FEE } from "@/lib/config";
import { formatOkb } from "@/lib/format";
import { FIXED_QUOTE_ASSETS } from "@/lib/quotes";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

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
  const { t } = useLocale();
  return (
    <section
      aria-label={t("About OKPad")}
      className="flex items-center justify-between gap-3 border-b border-line pb-3 pt-1 sm:items-end sm:gap-6 sm:pb-6 sm:pt-4"
    >
      <div className="min-w-0">
        <h1 className="font-display text-[28px] font-bold leading-[1.02] tracking-[-0.04em] text-ink sm:text-[54px]">
          <T>Drop it.{" "}
          <em className="whitespace-nowrap font-serif-editorial text-[33px] font-normal italic tracking-[-0.01em] text-chrome sm:text-[62px]">
            Trade it.
          </em></T>
        </h1>
        <p className="mt-2.5 hidden max-w-xl text-[15px] leading-relaxed text-mute sm:block">
          <T>Launch and trade tokens on X Layer paired with OKB, stablecoins, or wrapped stocks. Liquidity locks forever, with optional holder rewards.</T>
        </p>
        <dl className="mt-4 hidden flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-mute sm:flex">
          <div className="flex items-baseline gap-1">
            <dt className="sr-only"><T>Liquidity</T></dt>
            <dd>
              <a
                className="font-semibold text-ink underline decoration-white/25 underline-offset-4 hover:decoration-white/70"
                href={explorerAddressUrl(chainKey, LP_LOCKER_ADDRESS)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <T>LP locked forever</T>
              </a>
            </dd>
          </div>
          <div>
            <dt className="sr-only"><T>Creators earn</T></dt>
            <dd>
              <T><strong className="font-semibold text-ink">{v(CREATOR_BPS / 100)}%</strong> of {v(POOL_FEE / 10_000)}% fee to creators</T>
            </dd>
          </div>
          <div>
            <dt className="sr-only"><T>Holder rewards</T></dt>
            <dd>
              <T><strong className="font-semibold text-ink">Optional</strong> holder rewards</T>
            </dd>
          </div>
          <div>
            <dt className="sr-only"><T>Pairs</T></dt>
            <dd>
              <T><strong className="font-semibold text-ink">{v(FIXED_QUOTE_ASSETS.length)}</strong> pairs</T>
            </dd>
          </div>
          {launchFee !== null ? (
            <div>
              <dt className="sr-only"><T>Launch fee</T></dt>
              <dd className="tabular">
                <T><strong className="font-semibold text-ink">{v(formatOkb(launchFee))} OKB</strong> launch</T>
              </dd>
            </div>
          ) : null}
        </dl>
      </div>
      {onLaunch ? (
        <button
          type="button"
          onClick={onLaunch}
          className="btn-chrome h-10 shrink-0 whitespace-nowrap rounded-md px-3.5 font-display text-[13px] font-bold tracking-tight sm:h-12 sm:px-6 sm:text-[15px]"
        >
          <T>Launch a token →</T>
        </button>
      ) : null}
    </section>
  );
}
