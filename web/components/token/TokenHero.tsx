"use client";

import { AddressLink } from "@/components/AddressLink";
import { CopyAddressButton } from "@/components/CopyAddressButton";
import { OutsideLink } from "@/components/OutsideLink";
import { PriceChange } from "@/components/PriceChange";
import { ReportTokenButton } from "@/components/ReportTokenButton";
import { TokenArtwork } from "@/components/TokenArtwork";
import { WatchButton } from "@/components/WatchButton";
import { marketCapText, TokenAge } from "@/components/home/TokenCard";
import { explorerAddressUrl, type ChainKey } from "@/lib/chains";
import { tokenPriceText } from "@/lib/format";
import { isTelegramLink, isXLink, type TokenMeta } from "@/lib/metadata";
import { linkLabel } from "@/lib/outsideLink";
import type { TokenRow } from "@/lib/rpc";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const action =
  "tap inline-flex items-center rounded-lg border border-line px-3 text-xs sm:min-h-8 font-medium text-ink transition-colors hover:border-white/25";

/** Who this token is on the left, what it is worth on the right. */
export function TokenHero({
  token,
  meta,
  chainKey,
  change24h,
  watched,
  onToggleWatch,
  onShare,
  xShareUrl,
  onTrade,
  warning = null,
}: {
  token: TokenRow;
  meta: TokenMeta | null;
  chainKey: ChainKey;
  change24h: number | null;
  watched: boolean;
  onToggleWatch: () => void;
  onShare: () => void;
  xShareUrl: string;
  onTrade: (side: "buy" | "sell") => void;
  /** One plain sentence when this token may be posing as OKPad. Null shows nothing. */
  warning?: string | null;
}) {
  const { tx } = useLocale();
  const links = [
    { label: "X", href: isXLink(meta?.twitter) ? meta?.twitter : undefined },
    { label: en.profile_ProfileEditor.telegram, href: isTelegramLink(meta?.telegram) ? meta?.telegram : undefined },
  ].filter((l): l is { label: string; href: string } => Boolean(l.href));
  const actions = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <CopyAddressButton address={token.address} label={tx(en.WalletControls.copyAddress)} showAddress className={action + " gap-2"} />
          <button type="button" className={action} onClick={onShare}><T k="ReferralsPanel.share" /></button>
          <a className={action} href={xShareUrl} target="_blank" rel="noopener noreferrer"><T k="token_TokenHero.postOnX" /></a>
          <ReportTokenButton tokenAddress={token.address} />
        </div>
        <p className="mt-1 flex flex-wrap gap-x-4 text-[13px] [&>a]:inline-flex [&>a]:min-h-10 [&>a]:items-center sm:mt-2.5 sm:[&>a]:min-h-0">
          {links.map((link) => (
            <a key={link.label} aria-label={`${link.label}: ${linkLabel(link.href)}`} className="text-cobalt hover:underline" href={link.href} target="_blank" rel="noopener noreferrer nofollow ugc">
              {linkLabel(link.href)}
            </a>
          ))}
          {meta?.website ? <OutsideLink href={meta.website} className="min-h-10 text-cobalt hover:underline sm:min-h-0" /> : null}
          <a className="text-cobalt hover:underline" href={explorerAddressUrl(chainKey, token.address)} target="_blank" rel="noopener noreferrer"><T k="WalletControls.okxExplorer" /></a>
        </p>
      </>
  );
  return (
    <header className="grid gap-5 md:grid-cols-[minmax(0,1fr)_auto] md:gap-10" data-testid="token-hero">
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-4 sm:grid-rows-[auto_1fr] sm:gap-x-5 sm:gap-y-3">
        <TokenArtwork address={token.address} image={meta?.image} eager className="w-20 self-start rounded-xl sm:row-span-2 sm:w-[140px] sm:rounded-2xl" />
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-2 md:justify-start">
            <h1 className="min-w-0 font-display text-[22px] font-semibold leading-tight tracking-tight text-ink sm:text-[28px]">
              {token.name} <span className="text-mute">{token.symbol}</span>
            </h1>
            <WatchButton name={token.name} watched={watched} onToggle={onToggleWatch} className="-mt-0.5 shrink-0" />
          </div>
          {/* IMPERSONATOR WARNING SLOT. Pass the text from the detection function as `warning` in TokenView. */}
          {warning ? (
            <p className="mt-1.5 text-sm font-medium leading-snug text-sell" role="note" data-testid="impersonator-warning">
              {tx(warning)}
            </p>
          ) : null}
          <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-mute">
            <span><T k="token_TokenHero.createdBy" parts={{ t0: <AddressLink address={token.creator} className="tabular text-ink hover:underline" /> }} /></span>
            <span><T k="token_TokenHero.launched" parts={{ t0: <TokenAge createdAt={token.createdAt} /> }} /></span>
            <span><T k="token_TokenHero.pair" vars={{ v0: token.quoteSymbol }} /></span>
          </p>
        </div>
        <div className="col-span-2 min-w-0 sm:col-span-1">{actions}</div>
      </div>
      <div className="md:text-right">
        <p className="text-[13px] text-mute"><T k="token_address_opengraphimage.marketCap" /></p>
        <p className="mt-0.5 flex flex-wrap items-baseline gap-x-3 md:justify-end" data-testid="token-market-cap">
          <span className="tabular text-[40px] font-semibold leading-none tracking-tight text-ink sm:text-[52px]">{marketCapText(token)}</span>
        </p>
        <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-sm md:justify-end">
          <PriceChange value={change24h} className="font-semibold" />
          {change24h !== null ? <span className="text-mute"><T k="token_TokenHero.in24Hours" /></span> : null}
          <span className="tabular text-ink">{tx(tokenPriceText(token))}</span>
          <span className="text-mute"><T k="token_TokenHero.perToken" /></span>
        </p>
        <div className="mt-3.5 hidden gap-2 md:flex md:justify-end">
          <button type="button" onClick={() => onTrade("buy")} className="h-10 w-28 rounded-lg bg-cta text-sm font-semibold text-cta-ink hover:bg-cta-hover"><T k="token_PhoneBar.buy" /></button>
          <button type="button" onClick={() => onTrade("sell")} className="h-10 w-28 rounded-lg border border-line text-sm font-semibold text-ink hover:border-white/25"><T k="token_PhoneBar.sell" /></button>
        </div>
      </div>
    </header>
  );
}
