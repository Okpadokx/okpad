"use client";

import { useEffect, useState } from "react";
import { formatEther, formatUnits } from "viem";
import type { ChainKey } from "@/lib/chains";
import { LAUNCH_FEE_OKB } from "@/lib/config";
import { formatDexNumber, formatUsdVolume, pillAddr } from "@/lib/format";
import { LAUNCH_GAS_CAP } from "@/lib/gasBuffer";
import { firstBuyShare, formatShare, launchCost, quoteFor, type LaunchStepId } from "@/lib/launchForm";
import { pairCode } from "@/lib/pairs";
import { startingMcLabel } from "@/lib/prices";
import { pairCoinWarning } from "@/lib/quotes";
import { readTelemetry } from "@/lib/rpc";
import { linkButton } from "./fields";
import { OkAddressReview } from "./OkAddressReview";
import type { LaunchFormState } from "./useLaunchForm";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const { tx } = useLocale();
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.08] py-2.5 text-sm last:border-b-0">
      <dt className="shrink-0 text-mute">{tx(label)}</dt>
      <dd className="min-w-0 text-right text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Section({ title, onEdit, children }: { title: string; onEdit?: () => void; children: React.ReactNode }) {
  const { tx } = useLocale();
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-sm font-medium text-ink">{tx(title)}</h4>
        {onEdit ? (
          <button type="button" className={linkButton} onClick={onEdit}><T k="launch_StepReview.edit" vars={{ v0: title.toLowerCase() }} parts={{ t0: <span className="sr-only">{tx(title).toLowerCase()}</span> }} /></button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

const withoutScheme = (url: string) => url.replace(/^https:\/\//, "");

export function StepReview({
  launch,
  chainKey,
  account,
  usdPrices,
  hasCustomAddress,
  customSalt = "",
  userPicked = false,
  okAddressMining = false,
  okAddressFallback = false,
}: {
  launch: LaunchFormState;
  chainKey: ChainKey;
  account: string | null;
  usdPrices: Record<string, number>;
  hasCustomAddress: boolean;
  customSalt?: string;
  userPicked?: boolean;
  okAddressMining?: boolean;
  okAddressFallback?: boolean;
}) {
  const { t, tx } = useLocale();
  const { form, goTo } = launch;
  const active = launch.step === "review";
  const quote = quoteFor(form);
  const preset = quote.presets.find((item) => item.id === form.preset) ?? quote.presets[0]!;
  const cost = launchCost(form.devBuy, quote, LAUNCH_FEE_OKB);
  const [gasPrice, setGasPrice] = useState<bigint | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    readTelemetry(chainKey)
      .then((value) => {
        if (!cancelled) setGasPrice(value.gasPrice);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [active, chainKey]);

  if (!cost) return null;
  const usd = (amount: bigint, id: string, decimals = 18) => {
    const value = Number(formatUnits(amount, decimals)) * (usdPrices[id] ?? 0);
    return value > 0 ? <span className="ml-2 text-mute">{formatUsdVolume(value)}</span> : null;
  };
  const buysWithOther = quote.kind !== "okb" && cost.buyAmount > 0n;
  const edit = (step: LaunchStepId) => () => goTo(step);

  return (
    <div className="grid gap-7">
      <Section title={tx(en.launch_StepReview.whatYouPay)}>
        <dl className="mt-2 rounded-lg border border-white/[0.12] px-3.5" data-testid="launch-cost">
          <Row label={tx(en.home_HomeIntro.launchFee)}>
            <span className="tabular"><T k="WalletControls.okb2" vars={{ v0: formatEther(cost.feeOkb) }} /></span>
          </Row>
          {cost.buyAmount > 0n ? (
            <Row label={tx(en.docs_page.yourFirstBuy)}>
              <span className="tabular">
                {formatUnits(cost.buyAmount, quote.kind === "okb" ? 18 : quote.decimals)} {quote.symbol}
              </span>
              <span className="block text-mute"><T k="launch_StepReview.ofTheSupply" vars={{ v0: formatShare(firstBuyShare(cost.buyAmount, preset.amount)) }} /></span>
            </Row>
          ) : null}
          <Row label={tx(en.launch_StepReview.networkGas)}>
            {gasPrice !== null ? (
              <span className="tabular"><T k="launch_StepReview.upToOkb" vars={{ v0: formatDexNumber(Number(formatEther(gasPrice * LAUNCH_GAS_CAP)), 6) }} /></span>
            ) : (
              tx(en.launch_StepReview.shownInYourWallet)
            )}
          </Row>
          <Row label={tx(en.launch_StepReview.totalBeforeGas)}>
            <span className="tabular font-semibold" data-testid="launch-total"><T k="launch_StepReview.okb" vars={{ v0: formatEther(cost.totalOkb), v1: buysWithOther ? " + " + formatUnits(cost.buyAmount, quote.decimals) + " " + quote.symbol : "" }} /></span>
            {buysWithOther ? null : usd(cost.totalOkb, "OKB")}
          </Row>
        </dl>
        {buysWithOther ? <p className="mt-2 text-sm text-mute"><T k="launch_StepReview.yourWalletWillAskYou" vars={{ v0: quote.symbol }} /></p> : null}
      </Section>

      <Section title={tx(en.ReferralsPanel.token)} onEdit={edit("token")}>
        <dl className="mt-1">
          <Row label={tx(en.profile_ProfileEditor.name)}>{form.name}</Row>
          <Row label={tx(en.launch_StepReview.ticker)}>{form.symbol}</Row>
          <Row label={tx(en.launch_StepReview.artwork)}>{form.image ? tx(en.launch_StepReview.added) : tx(en.launch_StepReview.noneABadgeWithYour)}</Row>
          <Row label={tx(en.launch_StepReview.description)}>{form.description.trim() || tx(en.launch_StepReview.none)}</Row>
        </dl>
        <OkAddressReview
          chainKey={chainKey}
          account={account}
          name={form.name}
          symbol={form.symbol}
          customSalt={customSalt}
          userPicked={userPicked}
          mining={okAddressMining}
          fallback={okAddressFallback}
          active={active}
        />
      </Section>

      <Section title={tx(en.launch_StepReview.market)} onEdit={edit("market")}>
        <dl className="mt-1">
          <Row label={tx(en.launch_PairPicker.pair)}>{pairCode(quote) === quote.symbol ? quote.symbol : pairCode(quote) + " (" + quote.symbol + ")"}</Row>
          <Row label={tx(en.launch_StepMarket.startingMarketCap)}>
            <span className="tabular">{startingMcLabel(quote, preset.amount, usdPrices[quote.id] ?? 0)}</span>
          </Row>
        </dl>
        {quote.kind === "coin" ? <p className="mt-2 text-sm text-ink">{pairCoinWarning(quote.symbol)}</p> : null}
      </Section>

      <Section title={tx(en.launch_StepReview.feesAndLinks)} onEdit={edit("fees")}>
        <dl className="mt-1">
          <Row label={tx(en.ProfileView.creatorFees)}>
            {form.feeTarget === "holders" ? (
              tx(en.launch_StepFees.tokenHolders)
            ) : form.feeTarget === "other" ? (
              <span className="font-mono text-[13px]">{form.feeRecipient}</span>
            ) : account ? (
              t("runtime.yourWallet2", { v0: pillAddr(account) })
            ) : (
              tx(en.launch_StepReview.theWalletYouConnect)
            )}
          </Row>
          <Row label={tx(en.launch_StepReview.extraTax)}>{form.taxBps / 100}%</Row>
          <Row label="X">{withoutScheme(form.twitter.trim()) || tx(en.launch_StepReview.none)}</Row>
          <Row label={tx(en.profile_ProfileEditor.telegram)}>{withoutScheme(form.telegram.trim()) || tx(en.launch_StepReview.none)}</Row>
          <Row label={tx(en.launch_LinkFields.website)}>{withoutScheme(form.website.trim()) || tx(en.launch_StepReview.none)}</Row>
          {hasCustomAddress ? <Row label={tx(en.launch_LaunchSuccess.tokenAddress)}><T k="launch_StepReview.customEnding" /></Row> : null}
        </dl>
      </Section>

      <section className="rounded-lg border border-white/[0.12] p-3.5">
        <h4 className="text-sm font-medium text-ink"><T k="launch_StepReview.thisIsPermanent" /></h4>
        <p className="mt-1.5 text-sm leading-relaxed text-mute"><T k="launch_StepReview.nobodyIncludingOkpadCanEdit" /></p>
      </section>
    </div>
  );
}
