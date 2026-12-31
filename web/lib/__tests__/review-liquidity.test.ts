import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatPoolQuoteLiquidity } from "../format.ts";
import { tokenFromJson, tokenToJson } from "../snapshotCodec.ts";
import type { TokenRow } from "../rpc.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Item 6: liquidity is the quote asset actually in the pool, scaled by the quote's decimals, plus USD.
test("formatPoolQuoteLiquidity scales by 18, 8 and 6 quote decimals", () => {
  assert.deepEqual(formatPoolQuoteLiquidity(5_936_972_694_634_215n, 18, "OKB", 86.37), {
    value: "0.005937 OKB",
    usd: "$0.51",
  });
  // 8-decimal xBTC: 12,345,678 units = 0.12345678 xBTC
  assert.equal(formatPoolQuoteLiquidity(12_345_678n, 8, "xBTC", 90_000).value, "0.123457 xBTC");
  assert.equal(formatPoolQuoteLiquidity(12_345_678n, 8, "xBTC", 90_000).usd, "$11.11K");
  // 6-decimal USDC: 2,500,000,000 units = 2,500 USDC
  assert.deepEqual(formatPoolQuoteLiquidity(2_500_000_000n, 6, "USDC", 1), { value: "2,500 USDC", usd: "$2.50K" });
  // The old bug: raw V3 L of ~1.79e23 formatted as 178.74K. A real pool balance never looks like that.
  assert.notEqual(formatPoolQuoteLiquidity(5_936_972_694_634_215n, 18, "OKB", 86).value, "178.74K");
});

test("formatPoolQuoteLiquidity handles zero, missing balance, and missing USD price", () => {
  assert.deepEqual(formatPoolQuoteLiquidity(0n, 6, "USDC", 1), { value: "0 USDC", usd: "$0" });
  assert.deepEqual(formatPoolQuoteLiquidity(undefined, 18, "OKB", 86), { value: "—", usd: "" });
  assert.deepEqual(formatPoolQuoteLiquidity(10n ** 18n, 18, "OKB", 0), { value: "1 OKB", usd: "" });
  assert.equal(formatPoolQuoteLiquidity(1n, 18, "OKB", 86).value, "<0.0001 OKB");
});

test("pool quote balance survives the snapshot round trip and stays undefined when absent", () => {
  const base = {
    address: "0x0000000000000000000000000000000000000001",
    creator: "0x0000000000000000000000000000000000000002",
    feeRecipient: "0x0000000000000000000000000000000000000002",
    name: "T",
    symbol: "T",
    metadataURI: "",
    createdAt: 1n,
    pool: "0x0000000000000000000000000000000000000003",
    positionId: 1n,
    lpNftTokenId: 1n,
    startingMcOkb: 0n,
    tokenIsToken0: true,
    quote: "0xe538905cf8410324e03A5A23C1c177a474D59b2b",
    startingMc: 0n,
    extraTaxBps: 0,
    quoteDecimals: 18,
    quoteSymbol: "OKB",
    tokenDecimals: 18,
    totalSupply: 0n,
    price: 0n,
    marketCap: 0n,
    volumeOkb: 0n,
    liquidity: 1n,
    quoteUsd: 86,
    priceUsd: 0,
    marketCapUsd: 0,
    volume24hUsd: 0,
    priceChange24hPct: null,
    txns24h: { buys: 0, sells: 0 },
  } as unknown as TokenRow;
  const withBalance = tokenFromJson(JSON.parse(JSON.stringify(tokenToJson({ ...base, poolQuoteBalance: 1927n }))));
  assert.equal(withBalance.poolQuoteBalance, 1927n);
  const without = tokenFromJson(JSON.parse(JSON.stringify(tokenToJson(base))));
  assert.equal(without.poolQuoteBalance, undefined);
});

test("token cards show pool quote liquidity instead of raw Uniswap L", () => {
  const app = read("components/home/TokenTable.tsx");
  assert.match(app, /formatPoolQuoteLiquidity\(/);
  assert.doesNotMatch(app, /formatPoolLiquidity\(/);
  assert.match(app + read("messages/en.ts"), /Liquidity in pool/);
});
