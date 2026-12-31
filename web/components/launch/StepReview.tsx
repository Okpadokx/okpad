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
import type { LaunchFormState } from "./useLaunchForm";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";
import { v } from "@/lib/i18n/text";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-white/[0.08] py-2.5 text-sm last:border-b-0">
      <dt className="shrink-0 text-mute">{label}</dt>
      <dd className="min-w-0 text-right text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Section({ title, onEdit, children }: { title: string; onEdit?: () => void; children: React.ReactNode }) {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-sm font-medium text-ink">{title}</h4>
        {onEdit ? (
          <button type="button" className={linkButton} onClick={onEdit}>
            <T>Edit<span className="sr-only"> {v(title.toLowerCase())}</span></T>
          </button>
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
}: {
  launch: LaunchFormState;
  chainKey: ChainKey;
  account: string | null;
  usdPrices: Record<string, number>;
  hasCustomAddress: boolean;
}) {
  const { t } = useLocale();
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
      <Section title={t("What you pay")}>
        <dl className="mt-2 rounded-lg border border-white/[0.12] px-3.5" data-testid="launch-cost">
          <Row label={t("Launch fee")}>
            <span className="tabular">{formatEther(cost.feeOkb)} OKB</span>
          </Row>
          {cost.buyAmount > 0n ? (
            <Row label={t("Your first buy")}>
              <span className="tabular">
                {formatUnits(cost.buyAmount, quote.kind === "okb" ? 18 : quote.decimals)} {quote.symbol}
              </span>
              <span className="block text-mute"><T>{v(formatShare(firstBuyShare(cost.buyAmount, preset.amount)))} of the supply</T></span>
            </Row>
          ) : null}
          <Row label={t("Network gas")}>
            {gasPrice !== null ? (
              <span className="tabular"><T>up to {v(formatDexNumber(Number(formatEther(gasPrice * LAUNCH_GAS_CAP)), 6))} OKB</T></span>
            ) : (
              t("Shown in your wallet")
            )}
          </Row>
          <Row label={t("Total before gas")}>
            <span className="tabular font-semibold" data-testid="launch-total">
              {formatEther(cost.totalOkb)} OKB
              {buysWithOther ? " + " + formatUnits(cost.buyAmount, quote.decimals) + " " + quote.symbol : ""}
            </span>
            {buysWithOther ? null : usd(cost.totalOkb, "OKB")}
          </Row>
        </dl>
        {buysWithOther ? <p className="mt-2 text-sm text-mute"><T>Your wallet will ask you to approve {v(quote.symbol)} first, then to confirm the launch.</T></p> : null}
      </Section>

      <Section title={t("Token")} onEdit={edit("token")}>
        <dl className="mt-1">
          <Row label={t("Name")}>{form.name}</Row>
          <Row label={t("Ticker")}>{form.symbol}</Row>
          <Row label={t("Artwork")}>{form.image ? t("Added") : t("None. A badge with your ticker is shown.")}</Row>
          <Row label={t("Description")}>{form.description.trim() || t("None")}</Row>
        </dl>
      </Section>

      <Section title={t("Market")} onEdit={edit("market")}>
        <dl className="mt-1">
          <Row label={t("Pair")}>{pairCode(quote) === quote.symbol ? quote.symbol : pairCode(quote) + " (" + quote.symbol + ")"}</Row>
          <Row label={t("Starting market cap")}>
            <span className="tabular">{startingMcLabel(quote, preset.amount, usdPrices[quote.id] ?? 0)}</span>
          </Row>
        </dl>
        {quote.kind === "coin" ? <p className="mt-2 text-sm text-ink">{pairCoinWarning(quote.symbol)}</p> : null}
      </Section>

      <Section title={t("Fees and links")} onEdit={edit("fees")}>
        <dl className="mt-1">
          <Row label={t("Creator fees")}>
            {form.feeTarget === "holders" ? (
              t("Token holders")
            ) : form.feeTarget === "other" ? (
              <span className="font-mono text-[13px]">{form.feeRecipient}</span>
            ) : account ? (
              t`Your wallet, ${pillAddr(account)}`
            ) : (
              t("The wallet you connect")
            )}
          </Row>
          <Row label={t("Extra tax")}>{form.taxBps / 100}%</Row>
          <Row label="X">{withoutScheme(form.twitter.trim()) || t("None")}</Row>
          <Row label="Telegram">{withoutScheme(form.telegram.trim()) || t("None")}</Row>
          <Row label={t("Website")}>{withoutScheme(form.website.trim()) || t("None")}</Row>
          {hasCustomAddress ? <Row label={t("Token address")}><T>Custom ending</T></Row> : null}
        </dl>
      </Section>

      <section className="rounded-lg border border-white/[0.12] p-3.5">
        <h4 className="text-sm font-medium text-ink"><T>This is permanent</T></h4>
        <p className="mt-1.5 text-sm leading-relaxed text-mute">
          <T>Nobody, including OKPad, can edit anything above once the token is live. The supply stays at 1 billion, the liquidity can never be withdrawn, and the launch fee isn&apos;t refunded.</T>
        </p>
      </section>
    </div>
  );
}
