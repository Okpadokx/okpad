"use client";

import { ShieldIcon } from "@/components/BrandMark";
import { TokenAvatar } from "@/components/TokenAvatar";
import { pillAddr } from "@/lib/format";
import { quoteFor, type LaunchForm } from "@/lib/launchForm";
import { pairCode } from "@/lib/pairs";
import { startingMcLabel } from "@/lib/prices";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export function feeTargetLabel(form: LaunchForm, account: string | null): string {
  if (form.feeTarget === "holders") return en.launch_StepFees.tokenHolders;
  if (form.feeTarget === "other") return form.feeRecipient ? pillAddr(form.feeRecipient) : en.launch_StepFees.anotherWallet;
  return account ? pillAddr(account) : en.terms_page.yourWallet;
}

/** The token as buyers will see it, updated as the form is filled in. */
export function TokenPreview({ form, account, usdPrices }: { form: LaunchForm; account: string | null; usdPrices: Record<string, number> }) {
  const { tx } = useLocale();
  const quote = quoteFor(form);
  const preset = quote.presets.find((item) => item.id === form.preset) ?? quote.presets[0]!;
  const shownLinks = [form.twitter.trim() && "X", form.telegram.trim() && "Telegram", form.website.trim() && tx(en.launch_LinkFields.website)].filter(Boolean);
  const rows = [
    [en.token_address_opengraphimage.marketCap, startingMcLabel(quote, preset.amount, usdPrices[quote.id] ?? 0)],
    [en.launch_PairPicker.pair, pairCode(quote)],
    [en.launch_TokenPreview.tax, form.taxBps / 100 + "%"],
    [en.ProfileView.creatorFees, feeTargetLabel(form, account)],
  ];
  return (
    <aside aria-label={tx(en.launch_TokenPreview.previewOfYourToken)} className="min-w-0 md:sticky md:top-20 md:self-start">
      <h3 className="mb-2.5 text-sm text-mute"><T k="launch_TokenPreview.preview" /></h3>
      <div className="rounded-2xl border border-line bg-card p-4">
        <div className="flex items-center gap-3">
          <TokenAvatar key={form.image} symbol={form.symbol || tx(en.TokenAvatar.tkn)} image={form.image} size={56} />
          <div className="min-w-0">
            <div className={"font-display text-lg font-semibold leading-tight [overflow-wrap:anywhere] " + (form.name ? "text-ink" : "text-mute")}>{form.name || tx(en.launch_TokenPreview.tokenName)}</div>
            <div className="mt-0.5 text-sm text-mute [overflow-wrap:anywhere]">{form.symbol || tx(en.launch_TokenPreview.ticker)}</div>
          </div>
        </div>
        {form.description ? <p className="mt-3 line-clamp-4 text-sm leading-relaxed text-mute">{form.description}</p> : null}
        {shownLinks.length > 0 ? <p className="mt-3 text-sm text-cobalt">{shownLinks.join(", ")}</p> : null}
        <dl className="mt-4 border-t border-white/[0.08] text-sm">
          {rows.map(([label, value]) => (
            <div key={tx(label)} className="flex items-baseline justify-between gap-3 border-b border-white/[0.08] py-2">
              <dt className="text-mute">{tx(label)}</dt>
              <dd className="tabular min-w-0 text-right text-ink">{typeof value === "string" ? tx(value) : value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 flex items-center gap-1.5 text-xs text-mute"><T k="launch_TokenPreview.liquidityLockedFromTheFirst" parts={{ t0: <ShieldIcon /> }} /></p>
      </div>
    </aside>
  );
}
