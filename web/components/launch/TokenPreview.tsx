import { TokenAvatar } from "@/components/TokenAvatar";
import { LAUNCH_FEE_OKB } from "@/lib/config";
import { pillAddr } from "@/lib/format";
import type { LaunchForm } from "@/lib/launchForm";

export function feeTargetLabel(form: LaunchForm, account: string | null): string {
  if (form.feeTarget === "holders") return "Token holders";
  if (form.feeTarget === "other") return form.feeRecipient ? pillAddr(form.feeRecipient) : "Another wallet";
  return "You";
}

/** A small card beside the form: supply, launch fee, who gets the creator fees, and the tax. */
export function TokenPreview({ form, account }: { form: LaunchForm; account: string | null }) {
  const rows = [
    ["Supply", "1,000,000,000"],
    ["Launch fee", LAUNCH_FEE_OKB + " OKB"],
    ["Fee recipient", feeTargetLabel(form, account)],
    ["Creator fee", form.taxBps / 100 + "%"],
  ];
  return (
    <aside aria-label="Preview of your token" className="min-w-0 max-md:order-2 md:sticky md:top-20 md:order-1 md:self-start">
      <div className="rounded-2xl border border-line bg-card p-4">
        <div className="flex items-center gap-3">
          <TokenAvatar key={form.image} symbol={form.symbol || "TKN"} image={form.image} size={56} />
          <div className="min-w-0">
            <div className={"font-display text-lg font-semibold leading-tight [overflow-wrap:anywhere] " + (form.name ? "text-ink" : "text-mute")}>{form.name || "Token name"}</div>
            <div className="mt-0.5 text-sm text-mute [overflow-wrap:anywhere]">{form.symbol ? "$" + form.symbol : "TICKER"}</div>
          </div>
        </div>
        <dl className="mt-4 border-t border-white/[0.08] text-sm" data-testid="launch-preview-rows">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 border-b border-white/[0.08] py-2 last:border-b-0">
              <dt className="text-mute">{label}</dt>
              <dd className="tabular min-w-0 text-right text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </aside>
  );
}
