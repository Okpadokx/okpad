import { ShieldIcon } from "@/components/BrandMark";
import { TokenAvatar } from "@/components/TokenAvatar";
import { pillAddr } from "@/lib/format";
import { quoteFor, type LaunchForm } from "@/lib/launchForm";
import { tryNormalizeTelegramLink, tryNormalizeWebsite, tryNormalizeXLink } from "@/lib/metadata";
import { pairCode } from "@/lib/pairs";
import { startingMcLabel } from "@/lib/prices";

export function feeTargetLabel(form: LaunchForm, account: string | null): string {
  if (form.feeTarget === "holders") return "Token holders";
  if (form.feeTarget === "other") return form.feeRecipient ? pillAddr(form.feeRecipient) : "Another wallet";
  return account ? pillAddr(account) : "Your wallet";
}

/** The token as buyers will see it, updated as the form is filled in. */
export function TokenPreview({ form, account, usdPrices }: { form: LaunchForm; account: string | null; usdPrices: Record<string, number> }) {
  const quote = quoteFor(form);
  const preset = quote.presets.find((item) => item.id === form.preset) ?? quote.presets[0]!;
  const shownLinks = [
    tryNormalizeXLink(form.twitter) || "",
    tryNormalizeTelegramLink(form.telegram) || "",
    tryNormalizeWebsite(form.website) || "",
  ].filter(Boolean);
  const rows = [
    ["Market cap", startingMcLabel(quote, preset.amount, usdPrices[quote.id] ?? 0)],
    ["Pair", pairCode(quote)],
    ["Tax", form.taxBps / 100 + "%"],
    ["Creator fees", feeTargetLabel(form, account)],
  ];
  return (
    <aside aria-label="Preview of your token" className="min-w-0 md:sticky md:top-20 md:self-start">
      <h3 className="mb-2.5 text-sm text-mute">Preview</h3>
      <div className="rounded-2xl border border-line bg-card p-4">
        <div className="flex items-center gap-3">
          <TokenAvatar key={form.image} symbol={form.symbol || "TKN"} image={form.image} size={56} />
          <div className="min-w-0">
            <div className={"font-display text-lg font-semibold leading-tight [overflow-wrap:anywhere] " + (form.name ? "text-ink" : "text-mute")}>{form.name || "Token name"}</div>
            <div className="mt-0.5 text-sm text-mute [overflow-wrap:anywhere]">{form.symbol || "TICKER"}</div>
          </div>
        </div>
        {form.description ? <p className="mt-3 line-clamp-4 text-sm leading-relaxed text-mute">{form.description}</p> : null}
        {shownLinks.length > 0 ? (
          <p className="mt-3 text-sm text-cobalt [overflow-wrap:anywhere]">{shownLinks.map((link) => link.replace(/^https:\/\//, "")).join(" · ")}</p>
        ) : null}
        <dl className="mt-4 border-t border-white/[0.08] text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 border-b border-white/[0.08] py-2">
              <dt className="text-mute">{label}</dt>
              <dd className="tabular min-w-0 text-right text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 flex items-center gap-1.5 text-xs text-mute">
          <ShieldIcon />
          Liquidity locked from the first block
        </p>
      </div>
    </aside>
  );
}
