import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { visibleExploreTokens } from "../config.ts";

/** Live TSTH pool slot0 sqrtPriceX96, token is token1, USDC quote. */
const TSTH_SQRT = 45973125833122540122683966318292642233n;

function priceFromSqrt(sqrtPriceX96: bigint, tokenIsToken0: boolean, tokenDecimals = 18, quoteDecimals = 18): bigint {
  const q192 = 2n ** 192n;
  const priceX192 = sqrtPriceX96 * sqrtPriceX96;
  const tokenScale = 10n ** BigInt(tokenDecimals);
  const quoteScale = 10n ** BigInt(quoteDecimals);
  const scale = 10n ** 18n;
  if (tokenIsToken0) return (priceX192 * tokenScale * scale) / (q192 * quoteScale);
  return (q192 * tokenScale * scale) / (priceX192 * quoteScale);
}

test("USDC pair spot price keeps sub-cent precision instead of rounding to 2 quote wei", () => {
  const src = readFileSync(new URL("../rpc.ts", import.meta.url), "utf8");
  assert.match(src, /QUOTE_PRICE_SCALE/);
  assert.match(src, /priceX192 \* tokenScale \* QUOTE_PRICE_SCALE/);
  const price = priceFromSqrt(TSTH_SQRT, false, 18, 6);
  const human = Number(price) / 1e18;
  assert.ok(human > 0.0000029 && human < 0.0000031, `human price ${human}`);
  const supply = 999999999999999999673642024n;
  const marketCap = (price * supply * 10n ** 6n) / (10n ** 18n * 10n ** 18n);
  const marketCapUsd = Number(marketCap) / 1e6;
  assert.ok(marketCapUsd > 2900 && marketCapUsd < 3050, `market cap ${marketCapUsd}`);
});

test("OKB pair spot price stays in 18-decimal quote units", () => {
  const price = priceFromSqrt(2n ** 96n, true, 18, 18);
  assert.equal(Number(price) / 1e18, 1);
});

test("home token count uses the same visible list as the cards", () => {
  const src = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");
  assert.match(src, /tokensLaunched: visibleExploreTokens\(tokens\)\.length/);
  const rows = [
    { address: "0xd435e90B35F2fBc04bf3b075830Ed6A2530C4a03", name: "Ok cat", symbol: "Okcat", metadataURI: "" },
    { address: "0xa8bF4f24A2462EEa648c24f2Dd6c371585Bb0000", name: "OkPad", symbol: "OKP", metadataURI: "" },
  ];
  assert.equal(visibleExploreTokens(rows).length, 1);
});

test("disconnected launch asks for a wallet before field errors", () => {
  const src = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");
  const walletAt = src.indexOf("Connect a wallet to launch your token.");
  const fieldsAt = src.indexOf("Fix the field marked in red above, then launch again.");
  assert.ok(walletAt > 0 && fieldsAt > walletAt);
});

test("docs SDK example uses a token listed on the live factory", () => {
  const docs = readFileSync(new URL("../../app/docs/page.tsx", import.meta.url), "utf8");
  assert.equal(docs.includes("0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F"), false);
  assert.match(docs, /okpad dividends 0xd435e90B35F2fBc04bf3b075830Ed6A2530C4a03 --json/);
});

test("trade tab loads the same market holders and trades as the token page", () => {
  const src = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");
  assert.match(src, /\/api\/token\/\$\{token\.address\}\/market/);
  assert.match(src, /\/api\/activity\?chain=/);
});
