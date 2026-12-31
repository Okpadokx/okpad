import { PAIR_COINS, type PairCoin } from "./pairCoins.ts";

/** "coin" is another OKPad coin (lib/pairCoins.ts). */
export type QuoteKind = "okb" | "usdc" | "stock" | "coin";
export type QuoteGroupId = "blue" | "stables" | "equities" | "coins";

export type QuoteAsset = {
  id: string;
  symbol: string;
  name: string;
  address: `0x${string}`;
  decimals: number;
  kind: QuoteKind;
  group: QuoteGroupId;
  ticker?: string;
  presets: { id: number; label: string; amount: bigint }[];
  /** How OKB reaches this asset: OKB to `token` at feeIn, then to the asset at feeOut. `token` is the asset itself for one pool. */
  hop?: { token: `0x${string}`; feeIn: number; feeOut: number };
  /** Kind "coin" only: what the coin itself is paired with. */
  base?: { symbol: PairCoin["base"]; address: `0x${string}`; decimals: number };
};

const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as const;
const USDC = "0xB6CEceAB302E2E4948951eE7843FC24E92933061" as const;
const USDG = "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8" as const;
const USDT0 = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736" as const;

function stock(
  symbol: string,
  ticker: string,
  address: `0x${string}`,
  start: bigint,
  hop: QuoteAsset["hop"],
): QuoteAsset {
  return {
    id: symbol,
    symbol,
    name: `${ticker} xStock`,
    address,
    decimals: 18,
    kind: "stock",
    group: "equities",
    ticker,
    hop,
    presets: [
      { id: 0, label: `${formatStock(start)} ${symbol} · ~$3.0k`, amount: start },
      { id: 1, label: `${formatStock((start * 100n) / 32n)} ${symbol}`, amount: (start * 100n) / 32n },
      { id: 2, label: `${formatStock((start * 200n) / 32n)} ${symbol}`, amount: (start * 200n) / 32n },
    ],
  };
}

function formatStock(amount: bigint): string {
  const whole = Number(amount) / 1e18;
  return whole.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

const COIN_BASES: Record<PairCoin["base"], NonNullable<QuoteAsset["base"]>> = {
  OKB: { symbol: "OKB", address: WOKB, decimals: 18 },
  USDC: { symbol: "USDC", address: USDC, decimals: 6 },
  USDG: { symbol: "USDG", address: USDG, decimals: 6 },
  USDT0: { symbol: "USDT0", address: USDT0, decimals: 6 },
};

/** A row of the pair coin list as a quote asset. OKPad coins have 18 decimals and trade in a 1% pool with their base. */
export function pairCoinAsset(coin: PairCoin): QuoteAsset {
  const base = COIN_BASES[coin.base];
  return {
    // The address, because another coin can have the same ticker as anything else in this list.
    id: "coin-" + coin.address.toLowerCase(),
    symbol: coin.symbol,
    name: coin.name,
    address: coin.address,
    decimals: 18,
    kind: "coin",
    group: "coins",
    base,
    hop: coin.base === "OKB" ? { token: coin.address, feeIn: 10_000, feeOut: 0 } : { token: base.address, feeIn: 500, feeOut: 10_000 },
    presets: coin.presets.map((amount, id) => ({ id, label: `${formatStock(BigInt(amount))} ${coin.symbol}`, amount: BigInt(amount) })),
  };
}

export const QUOTE_ASSETS: QuoteAsset[] = [
  {
    id: "OKB",
    symbol: "OKB",
    name: "OKB",
    address: WOKB,
    decimals: 18,
    kind: "okb",
    group: "blue",
    presets: [
      { id: 0, label: "32 OKB · ~$2.7k", amount: 32n * 10n ** 18n },
      { id: 1, label: "100 OKB", amount: 100n * 10n ** 18n },
      { id: 2, label: "200 OKB", amount: 200n * 10n ** 18n },
    ],
  },
  {
    id: "xBTC",
    symbol: "xBTC",
    name: "OKX Wrapped BTC",
    address: "0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f",
    decimals: 8,
    kind: "stock",
    group: "blue",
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
    group: "blue",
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
    group: "blue",
    ticker: "SOL",
    hop: { token: USDG, feeIn: 500, feeOut: 500 },
    presets: [
      { id: 0, label: "50.66 xSOL · ~$3.0k", amount: 50662581911n },
      { id: 1, label: "158.32 xSOL", amount: 158320568471n },
      { id: 2, label: "316.64 xSOL", amount: 316641136943n },
    ],
  },
  {
    id: "USDC",
    symbol: "USDC",
    name: "USDC",
    address: USDC,
    decimals: 6,
    kind: "usdc",
    group: "stables",
    hop: { token: USDC, feeIn: 500, feeOut: 0 },
    presets: [
      { id: 0, label: "3,000 USDC · ~$3.0k", amount: 3_000_000_000n },
      { id: 1, label: "9,375 USDC", amount: 9_375_000_000n },
      { id: 2, label: "18,750 USDC", amount: 18_750_000_000n },
    ],
  },
  {
    id: "USDG",
    symbol: "USDG",
    name: "Global Dollar",
    address: USDG,
    decimals: 6,
    kind: "usdc",
    group: "stables",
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
    address: USDT0,
    decimals: 6,
    kind: "usdc",
    group: "stables",
    hop: { token: USDT0, feeIn: 500, feeOut: 0 },
    presets: [
      { id: 0, label: "3,002.25 USDT0 · ~$3.0k", amount: 3002248911n },
      { id: 1, label: "9,382.03 USDT0", amount: 9382027846n },
      { id: 2, label: "18,764.06 USDT0", amount: 18764055693n },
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
  ...PAIR_COINS.map(pairCoinAsset),
];

/** The pairs that are always there: OKB, stablecoins, major coins and wrapped stocks. */
export const FIXED_QUOTE_ASSETS: readonly QuoteAsset[] = QUOTE_ASSETS.filter((asset) => asset.kind !== "coin");

export const TAX_PRESETS = [
  { bps: 0, label: "0%" },
  { bps: 100, label: "1%" },
  { bps: 200, label: "2%" },
  { bps: 300, label: "3%" },
  { bps: 400, label: "4%" },
  { bps: 500, label: "5%" },
] as const;

export const QUOTE_GROUPS = [
  { id: "blue", label: "Blue-Chips" },
  { id: "stables", label: "Stables" },
  { id: "equities", label: "Wrapped Equities" },
] as const;

export function quoteByAddress(address?: string | null): QuoteAsset | undefined {
  if (!address) return undefined;
  return QUOTE_ASSETS.find((item) => item.address.toLowerCase() === address.toLowerCase());
}

export function quoteKind(address?: string | null): QuoteKind {
  return quoteByAddress(address)?.kind ?? "okb";
}

/** The pair coin a token is priced in, or null for every other kind of pair. */
export function pairCoinOf(token: { quote?: string | null }): QuoteAsset | null {
  const asset = quoteByAddress(token.quote);
  return asset?.kind === "coin" ? asset : null;
}

/** Said wherever someone picks or meets a coin priced in another OKPad coin. */
export function pairCoinWarning(symbol: string): string {
  return `This coin is priced in ${symbol}. If ${symbol} falls, this coin's dollar value falls too.`;
}
