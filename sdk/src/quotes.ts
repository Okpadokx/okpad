import { XLAYER_MAINNET_ADDRESSES, type Address } from "./addresses.js";

export type QuoteKind = "okb" | "usdc" | "stock";

export interface QuotePreset {
  readonly id: 0 | 1 | 2;
  readonly label: string;
  readonly amount: bigint;
}

export interface QuoteHop {
  readonly token: Address;
  readonly feeIn: number;
  readonly feeOut: number;
}

export interface QuoteAsset {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly address: Address;
  readonly decimals: number;
  readonly kind: QuoteKind;
  readonly ticker?: string;
  readonly presets: readonly [QuotePreset, QuotePreset, QuotePreset];
  readonly hop?: QuoteHop;
}

const { WOKB, USDC, USDG } = XLAYER_MAINNET_ADDRESSES;

function formatStock(amount: bigint): string {
  const whole = Number(amount) / 1e18;
  return whole.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function stock(
  symbol: string,
  ticker: string,
  address: Address,
  start: bigint,
  hop: QuoteHop,
): QuoteAsset {
  return {
    id: symbol,
    symbol,
    name: `${ticker} xStock`,
    address,
    decimals: 18,
    kind: "stock",
    ticker,
    hop,
    presets: [
      { id: 0, label: `${formatStock(start)} ${symbol} · ~$3.0k`, amount: start },
      { id: 1, label: `${formatStock((start * 100n) / 32n)} ${symbol}`, amount: (start * 100n) / 32n },
      { id: 2, label: `${formatStock((start * 200n) / 32n)} ${symbol}`, amount: (start * 200n) / 32n },
    ],
  };
}

/** All 15 live-verified X Layer Mainnet (196) quote assets configured on DirectLaunchFactory. */
export const QUOTE_ASSETS: readonly QuoteAsset[] = [
  {
    id: "OKB",
    symbol: "OKB",
    name: "OKB",
    address: WOKB,
    decimals: 18,
    kind: "okb",
    presets: [
      { id: 0, label: "32 OKB · ~$2.7k", amount: 32n * 10n ** 18n },
      { id: 1, label: "100 OKB", amount: 100n * 10n ** 18n },
      { id: 2, label: "200 OKB", amount: 200n * 10n ** 18n },
    ],
  },
  {
    id: "USDC",
    symbol: "USDC",
    name: "USDC",
    address: USDC,
    decimals: 6,
    kind: "usdc",
    hop: { token: USDC, feeIn: 500, feeOut: 0 },
    presets: [
      { id: 0, label: "3,000 USDC · ~$3.0k", amount: 3_000_000_000n },
      { id: 1, label: "9,375 USDC", amount: 9_375_000_000n },
      { id: 2, label: "18,750 USDC", amount: 18_750_000_000n },
    ],
  },
  stock("wNVDAx", "NVDA", "0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5", 20960769638453260288n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wTSLAx", "TSLA", "0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171", 7636165796207560704n, { token: USDC, feeIn: 500, feeOut: 500 }),
  stock("wSPCXx", "SPCX", "0x8e2eeD8b8B5E13Ea7BF38e50d7821d2C57309072", 19262118705261764608n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wAAPLx", "AAPL", "0x943BF64D566c32A2Bcd41AC92FB63C111cC9De8f", 8678584532928583680n, { token: USDC, feeIn: 500, feeOut: 500 }),
  stock("wSPYx", "SPY", "0xE7E553Cd128F0011777323A0b44a7b96EA1CB540", 4018587541908741120n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wCOINx", "COIN", "0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e", 19593849153728090112n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wMSTRx", "MSTR", "0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB", 40252735666794307584n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wMETAx", "META", "0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56", 4086488433016739840n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wGOOGLx", "GOOGL", "0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f", 10277744792957263872n, { token: USDC, feeIn: 500, feeOut: 500 }),
  stock("wAMZNx", "AMZN", "0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90", 10979109507379918848n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wMSFTx", "MSFT", "0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0", 6421243921516512256n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wHOODx", "HOOD", "0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8", 38938971002109231104n, { token: USDG, feeIn: 500, feeOut: 3000 }),
  stock("wCRCLx", "CRCL", "0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8", 49949228686738137088n, { token: USDC, feeIn: 500, feeOut: 500 }),
];

export const TAX_PRESETS = [
  { bps: 0, label: "0%" },
  { bps: 100, label: "1%" },
  { bps: 200, label: "2%" },
  { bps: 300, label: "3%" },
] as const;

export function quoteByAddress(address: string | null | undefined): QuoteAsset | undefined {
  if (!address) return undefined;
  const target = address.toLowerCase();
  return QUOTE_ASSETS.find((q) => q.address.toLowerCase() === target);
}

export function quoteBySymbol(symbol: string | null | undefined): QuoteAsset | undefined {
  if (!symbol) return undefined;
  const target = symbol.toLowerCase();
  return QUOTE_ASSETS.find((q) => q.symbol.toLowerCase() === target);
}

export function isAllowedQuote(address: string | null | undefined): boolean {
  return quoteByAddress(address) !== undefined;
}
