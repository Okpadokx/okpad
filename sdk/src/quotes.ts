import { XLAYER_MAINNET_ADDRESSES, type Address } from "./addresses.js";
import { PAIR_COINS, type PairCoin } from "./pairCoins.js";
import { V1_5_SUITE } from "./suites.js";

/** "coin" is another OKPad coin (pairCoins.ts). */
export type QuoteKind = "okb" | "usdc" | "stock" | "coin";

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

/** A pair coin as a quote asset: 18 decimals, traded in a 1% pool with OKB or a stablecoin. */
export function pairCoinQuote(coin: PairCoin): QuoteAsset {
  const base = FIXED_QUOTE_ASSETS.find((quote) => quote.symbol === coin.base)!.address;
  const [a, b, c] = coin.presets.map((amount) => BigInt(amount)) as [bigint, bigint, bigint];
  const label = (amount: bigint) => `${formatStock(amount)} ${coin.symbol}`;
  return {
    id: "coin-" + coin.address.toLowerCase(),
    symbol: coin.symbol,
    name: coin.name,
    address: coin.address,
    decimals: 18,
    kind: "coin",
    hop: coin.base === "OKB" ? { token: coin.address, feeIn: 10_000, feeOut: 0 } : { token: base, feeIn: 500, feeOut: 10_000 },
    presets: [{ id: 0, label: label(a), amount: a }, { id: 1, label: label(b), amount: b }, { id: 2, label: label(c), amount: c }],
  };
}

/** Pair coins need the V1.6 contracts, so none are offered while the SDK launches on V1.5. */
export function takesPairCoins(factory: string = XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory): boolean {
  return factory.toLowerCase() !== V1_5_SUITE.factory.toLowerCase();
}

/** The 29 live-verified X Layer Mainnet (196) quote assets configured on DirectLaunchFactory. */
const FIXED_QUOTE_ASSETS: readonly QuoteAsset[] = [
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
  stock("wMSTRx", "MSTR", "0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB", 40252735666794307584n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wMETAx", "META", "0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56", 4086488433016739840n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wGOOGLx", "GOOGL", "0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f", 10277744792957263872n, { token: USDC, feeIn: 500, feeOut: 500 }),
  stock("wMSFTx", "MSFT", "0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0", 6421243921516512256n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wCRCLx", "CRCL", "0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8", 49949228686738137088n, { token: USDC, feeIn: 500, feeOut: 500 }),
  {
    id: "USDG",
    symbol: "USDG",
    name: "Global Dollar",
    address: USDG,
    decimals: 6,
    kind: "usdc",
    hop: { token: USDG, feeIn: 500, feeOut: 0 },
    presets: [
      { id: 0, label: "2,999.23 USDG · ~$3.0k", amount: 2999230153n },
      { id: 1, label: "9,372.59 USDG", amount: 9372594228n },
      { id: 2, label: "18,745.19 USDG", amount: 18745188456n },
    ],
  },
  {
    id: "USDT0",
    symbol: "USDT0",
    name: "USDT0",
    address: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736",
    decimals: 6,
    kind: "usdc",
    hop: { token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", feeIn: 500, feeOut: 0 },
    presets: [
      { id: 0, label: "3,002.25 USDT0 · ~$3.0k", amount: 3002248911n },
      { id: 1, label: "9,382.03 USDT0", amount: 9382027846n },
      { id: 2, label: "18,764.06 USDT0", amount: 18764055693n },
    ],
  },
  {
    id: "xBTC",
    symbol: "xBTC",
    name: "OKX Wrapped BTC",
    address: "0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f",
    decimals: 8,
    kind: "stock",
    ticker: "BTC",
    hop: { token: USDG, feeIn: 500, feeOut: 500 },
    presets: [
      { id: 0, label: "0.06197703 xBTC · ~$3.0k", amount: 6197703n },
      { id: 1, label: "0.19367821 xBTC", amount: 19367821n },
      { id: 2, label: "0.38735643 xBTC", amount: 38735643n },
    ],
  },
  {
    id: "xETH",
    symbol: "xETH",
    name: "OKX Wrapped ETH",
    address: "0xE7B000003A45145decf8a28FC755aD5eC5EA025A",
    decimals: 18,
    kind: "stock",
    ticker: "ETH",
    hop: { token: USDG, feeIn: 500, feeOut: 500 },
    presets: [
      { id: 0, label: "1.92 xETH · ~$3.0k", amount: 1923895085671386364n },
      { id: 1, label: "6.01 xETH", amount: 6012172142723082387n },
      { id: 2, label: "12.02 xETH", amount: 12024344285446164775n },
    ],
  },
  {
    id: "xSOL",
    symbol: "xSOL",
    name: "OKX Wrapped SOL",
    address: "0x505000008DE8748DBd4422ff4687a4FC9bEba15b",
    decimals: 9,
    kind: "stock",
    ticker: "SOL",
    hop: { token: USDG, feeIn: 500, feeOut: 500 },
    presets: [
      { id: 0, label: "50.66 xSOL · ~$3.0k", amount: 50662581911n },
      { id: 1, label: "158.32 xSOL", amount: 158320568471n },
      { id: 2, label: "316.64 xSOL", amount: 316641136943n },
    ],
  },
  stock("wQQQx", "QQQ", "0x4C1AE29c159838fC1b224636E28E086EB69101f7", 4410769502426843191n, { token: USDC, feeIn: 500, feeOut: 500 }),
  stock("wPOPMTx", "POPMT", "0x4Ebf5Fd25B02022AfaD96E2fA25dA54A246FDEd0", 168170484798429886591n, { token: USDC, feeIn: 500, feeOut: 500 }),
  stock("wXIAOx", "XIAO", "0x076CF393E701839FC7a5832D2c68AaFA235682AE", 977256328293058789238n, { token: USDC, feeIn: 500, feeOut: 500 }),
  stock("wGMEx", "GME", "0x459D3ae62B86cC6125e06260DddFd3AFED24A877", 134028242885924066220n, { token: USDC, feeIn: 500, feeOut: 500 }),
  stock("wTCENTx", "TCENT", "0x41333Df9E7639188BBfca5522dC4844398Af9f9E", 66558814371534696608n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wBRK.Bx", "BRK.B", "0xC3A8D2e18D33e0800F84cb4ca6529D18fAd225df", 5099093043103264079n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wKOx", "KO", "0xE4784B45415AAc58b289f9373314261c788C91e8", 30950236329436835934n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wANTx", "ANT", "0xabec6AeAb037b77c09a2a99264F9C81a35B02649", 19070238001858288297n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wMCDx", "MCD", "0xc6639026a3a862cd4fcbae3f67cB2D25A2959d37", 10163454805156971474n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wMEITx", "MEIT", "0xad1b65C8556957cf23d1B5e9accdc449b415fA97", 336196280390109660427n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wTTWOx", "TTWO", "0xC30A91A854cFff001656cEA8F76005009bf62546", 14293385629664254903n, { token: USDG, feeIn: 500, feeOut: 500 }),
  stock("wBABAx", "BABA", "0x74dbAec9d7e382F7f761AB4fAd49cE1eBb2bad7b", 35944650205658342555n, { token: USDG, feeIn: 500, feeOut: 500 }),
];

/** The 29 fixed quote assets, then any OKPad coins turned on as pairs. */
export const QUOTE_ASSETS: readonly QuoteAsset[] = [...FIXED_QUOTE_ASSETS, ...(takesPairCoins() ? PAIR_COINS.map(pairCoinQuote) : [])];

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
