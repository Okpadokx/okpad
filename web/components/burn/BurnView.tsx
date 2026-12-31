import { T, Tx } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import Link from "@/components/LocaleLink";
import { AddressLink } from "@/components/AddressLink";
import { ghostButton, pageTitle, sectionTitle } from "@/components/earn/styles";
import { BURN_MAP_ENABLED } from "@/lib/burnMapConfig";
import { explorerAddressUrl, CHAINS, type ChainKey } from "@/lib/chains";
import { BUYBACK_BPS, CREATOR_BPS, FEE_ROUTER_ADDRESS, POOL_FEE, TREASURY_BPS } from "@/lib/config";
import { buybackStage } from "@/lib/earnings";
import { formatOkb, formatTokens, formatUsdVolume, quoteUnits, shortAddr } from "@/lib/format";
import type { BurnTapeItem, FeeRouterState } from "@/lib/rpc";

/** What the buyback is, and only the numbers that already exist. */
export function BurnView({
  feeRouter,
  burns,
  publicPendingBuyback,
  okbUsd,
  chainKey,
  ready,
}: {
  feeRouter: FeeRouterState | null;
  burns: BurnTapeItem[];
  publicPendingBuyback: bigint;
  okbUsd: number;
  chainKey: ChainKey;
  ready: boolean;
}) {
  const { t } = useLocale();
  const stage = buybackStage(feeRouter);
  const share = `${BUYBACK_BPS / 100}%`;
  const spent = feeRouter?.totalOkbSpentOnBuybacks ?? 0n;
  const burned = feeRouter?.totalMainTokenBurned ?? 0n;
  const okb = (amount: bigint) => ({ value: `${formatOkb(amount)} OKB`, note: okbUsd > 0 ? formatUsdVolume(quoteUnits(amount) * okbUsd) : undefined });
  const figures = [
    ...(burned > 0n ? [{ term: t("burn_BurnView.tokensBurned"), value: formatTokens(burned, 0), note: t("burn_BurnView.goneForGood") }] : []),
    ...(spent > 0n ? [{ term: t("burn_BurnView.spentOnBuybacks"), ...okb(spent) }] : []),
    ...(publicPendingBuyback > 0n ? [{ term: stage === "running" ? t("burn_BurnView.waitingForTheNextBuyback") : t("burn_BurnView.savedSoFar"), ...okb(publicPendingBuyback) }] : []),
  ];

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-9 pb-8 pt-2 sm:pt-4">
      <section>
        <h1 className={pageTitle}><T k="burn_BurnView.buybackAndBurn" /></h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-mute" data-testid="burn-explainer">
          {stage === "running" ? (
            <T k="burn_BurnView.ofEveryTradingFeeOn" vars={{ v0: share }} parts={{ t0: <AddressLink address={feeRouter!.mainToken} className="tabular text-ink hover:underline" /> }} />
          ) : stage === "chosen" ? (
            <T k="burn_BurnView.theOfficialTokenIsOnce" vars={{ v0: share }} parts={{ t0: <AddressLink address={feeRouter!.mainToken} className="tabular text-ink hover:underline" /> }} />
          ) : stage === "unknown" ? (
            <T k="burn_BurnView.ofEveryTradingFeeIs" vars={{ v0: share }} />
          ) : (
            <T k="burn_BurnView.theOfficialOkpadTokenIs" vars={{ v0: share }} />
          )}
        </p>
        {figures.length > 0 ? (
          <dl className="mt-7 flex flex-wrap gap-x-12 gap-y-5" data-testid="burn-figures">
            {figures.map((f) => (
              <div key={f.term} className="min-w-0">
                <dt className="text-[13px] text-mute">{f.term}</dt>
                <dd className="tabular mt-0.5 text-[28px] font-semibold leading-tight tracking-tight text-ink sm:text-[36px]">{f.value}</dd>
                {f.note ? <dd className="mt-0.5 text-[13px] text-mute">{f.note}</dd> : null}
              </div>
            ))}
          </dl>
        ) : null}
        {ready && stage === "unknown" ? <p className="mt-4 text-sm text-mute" role="status"><T k="burn_BurnView.theFeeContractCouldNot" /></p> : null}
      </section>

      <section aria-labelledby="burn-split">
        <h2 id="burn-split" className={sectionTitle}><T k="burn_BurnView.whereATradingFeeGoes" vars={{ v0: POOL_FEE / 10_000 }} /></h2>
        <div className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-sm" aria-hidden="true">
          <span className="bg-white/25" style={{ width: CREATOR_BPS / 100 + "%" }} />
          <span className="bg-emerald" style={{ width: BUYBACK_BPS / 100 + "%" }} />
          <span className="flex-1 bg-white/10" />
        </div>
        <dl className="mt-3 grid grid-cols-[70fr_20fr_10fr] gap-0.5 text-[13px] max-sm:grid-cols-3">
          <Share term={t("runtime.tokenCreator")} bps={CREATOR_BPS} />
          <Share term={t("runtime.buybackLabel")} bps={BUYBACK_BPS} />
          <Share term="OKPad" bps={TREASURY_BPS} />
        </dl>
      </section>

      {burns.length > 0 ? (
        <section aria-labelledby="burn-latest">
          <h2 id="burn-latest" className={sectionTitle}><T k="burn_BurnView.latestBurns" /></h2>
          <ul className="mt-2 divide-y divide-white/[0.06] border-t border-line text-sm">
            {burns.map((b) => (
              <li key={b.txHash} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                <span className="text-mute">
                  <T k="burn_BurnView.tokensBurnedForOkb" vars={{ v0: formatTokens(b.tokensBurned, 0), v1: formatOkb(b.okbSpent) }} parts={{ t0: <span className="tabular font-semibold text-ink" />, t1: <span className="tabular text-ink" /> }} />
                </span>
                <a className="tabular text-[13px] text-mute hover:text-ink hover:underline" href={`${CHAINS[chainKey].explorer}/tx/${b.txHash}`} target="_blank" rel="noopener noreferrer">
                  {shortAddr(b.txHash)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {BURN_MAP_ENABLED ? (
        <p className="text-[15px] text-mute">
          Every coin can be burned too.{" "}
          <Link href="/map" className="text-ink underline underline-offset-4">
            See the Burn Map
          </Link>
        </p>
      ) : null}

      <div>
        <a className={ghostButton + " w-full sm:w-auto"} href={explorerAddressUrl(chainKey, FEE_ROUTER_ADDRESS)} target="_blank" rel="noopener noreferrer">
          <T k="burn_BurnView.seeTheFeeContractOn" />
        </a>
      </div>
    </div>
  );
}

function Share({ term, bps }: { term: string; bps: number }) {
  return (
    <div className="min-w-0">
      <dt className="text-mute">{term}</dt>
      <dd className="tabular font-semibold text-ink">{bps / 100}%</dd>
    </div>
  );
}
