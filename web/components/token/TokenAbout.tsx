import { OutsideLink } from "@/components/OutsideLink";
import { CREATOR_BPS, POOL_FEE } from "@/lib/config";
import { formatTokens, formatUsdVolume } from "@/lib/format";
import { isTelegramLink, isXLink, type TokenMeta } from "@/lib/metadata";
import { linkLabel } from "@/lib/outsideLink";
import type { TokenRow } from "@/lib/rpc";
import { creatorFeeOnVolume } from "@/lib/tradeFlow";

function createdText(createdAt: bigint): string {
  const ms = Number(createdAt) * 1000;
  if (!Number.isFinite(ms) || ms <= 0) return "Unknown";
  return new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Name, socials, description, volume, creator earnings, supply and created date. Nothing else. */
export function TokenAbout({
  token,
  meta,
  volume24hUsd,
  paysHolders,
}: {
  token: TokenRow;
  meta: TokenMeta | null;
  volume24hUsd: number;
  paysHolders: boolean;
}) {
  const links = [
    { label: "X", href: isXLink(meta?.twitter) ? meta?.twitter : undefined },
    { label: "Telegram", href: isTelegramLink(meta?.telegram) ? meta?.telegram : undefined },
  ].filter((l): l is { label: string; href: string } => Boolean(l.href));
  const supply = token.tokenDecimals === 18 ? formatTokens(token.totalSupply, 0) : (Number(token.totalSupply) / 10 ** token.tokenDecimals).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const rows: [string, string][] = [
    ["24h volume", volume24hUsd > 0 ? formatUsdVolume(volume24hUsd) : "$0"],
    [paysHolders ? "Earned by holders, 24h" : "Creator earned, 24h", "~" + formatUsdVolume(creatorFeeOnVolume(volume24hUsd, POOL_FEE, CREATOR_BPS))],
    ["Supply", supply],
    ["Created", createdText(token.createdAt)],
  ];
  if (token.extraTaxBps > 0) rows.push(["Tax", token.extraTaxBps / 100 + "%"]);
  return (
    <section aria-labelledby="about-heading" data-testid="token-about">
      <h2 id="about-heading" className="font-display text-sm font-semibold text-ink">
        About
      </h2>
      <p className="mt-2 text-[15px] text-ink">
        {token.name} <span className="text-mute">${token.symbol}</span>
      </p>
      {links.length > 0 || meta?.website ? (
        <p className="mt-1 flex flex-wrap gap-x-4 text-[13px]" data-testid="token-about-links">
          {links.map((link) => (
            <a key={link.label} aria-label={`${link.label}: ${linkLabel(link.href)}`} className="text-cobalt hover:underline" href={link.href} target="_blank" rel="noopener noreferrer nofollow ugc">
              {linkLabel(link.href)}
            </a>
          ))}
          {meta?.website ? <OutsideLink href={meta.website} className="text-cobalt hover:underline" /> : null}
        </p>
      ) : null}
      {meta?.description ? <p className="mt-2 max-w-prose text-sm leading-relaxed text-mute">{meta.description}</p> : null}
      <dl className="mt-3 divide-y divide-white/[0.06] border-y border-white/[0.06] text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 py-2" data-about-row="">
            <dt className="text-mute">{label}</dt>
            <dd className="tabular min-w-0 text-right text-ink">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
