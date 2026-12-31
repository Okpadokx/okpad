/**
 * Logos for the coins a token can be paired with.
 * OKB: the official OKB icon from OKX (https://www.okx.com/cdn/oksupport/asset/currency/icon/okb.png).
 *   OKX's trademark, used only to identify OKB as the pair currency.
 * BTC, ETH, SOL, USDC, USDT: cryptocurrency-icons by spothq, CC0 1.0 (https://github.com/spothq/cryptocurrency-icons).
 * USDG, wrapped stocks and OKPad coins have no logo file here, so they show their symbol only.
 */
const LOGOS: Record<string, string> = {
  OKB: "/quotes/okb.png",
  BTC: "/quotes/btc.svg",
  xBTC: "/quotes/btc.svg",
  ETH: "/quotes/eth.svg",
  xETH: "/quotes/eth.svg",
  SOL: "/quotes/sol.svg",
  xSOL: "/quotes/sol.svg",
  USDC: "/quotes/usdc.svg",
  USDT: "/quotes/usdt.svg",
  USDT0: "/quotes/usdt.svg",
};

export function quoteLogoSrc(symbol: string | null | undefined): string | null {
  if (!symbol) return null;
  return LOGOS[symbol] ?? LOGOS[symbol.toUpperCase()] ?? null;
}

export function QuoteLogo({ symbol, size = 16, className = "" }: { symbol: string | null | undefined; size?: number; className?: string }) {
  const src = quoteLogoSrc(symbol);
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      data-testid="quote-logo"
      data-quote={symbol ?? ""}
      className={"inline-block shrink-0 rounded-full align-[-0.15em] " + className}
      style={{ width: size, height: size }}
    />
  );
}
