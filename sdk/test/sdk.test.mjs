import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getAddress, isAddress } from "viem";
import {
  XLAYER_MAINNET_ADDRESSES,
  XLAYER_MAINNET_CHAIN_ID,
  QUOTE_ASSETS,
  quoteByAddress,
  quoteBySymbol,
  isAllowedQuote,
  splitProtocolFee,
  calculateExtraTax,
  sqrtPriceX96ToPrice,
  sqrtPriceX96ToMarketCap,
  priceToSqrtPriceX96,
  validateLaunchParams,
  encodeLaunchQuotedCall,
  encodeCollectFeesCall,
  encodeClaimCreatorFeesCall,
  encodeBuyWithOkbCall,
  encodeSellForQuoteCall,
  directLaunchFactoryAbi,
  feeRouterAbi,
  lpLockerAbi,
  taxRouterAbi,
  launchpadTokenAbi,
} from "../dist/index.js";

test("X Layer Mainnet 196 addresses are valid, checksummed, and distinct", () => {
  assert.equal(XLAYER_MAINNET_CHAIN_ID, 196);
  assert.equal(XLAYER_MAINNET_ADDRESSES.mainToken, null);

  const addrEntries = [
    ["DirectLaunchFactory", XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory],
    ["FeeRouter", XLAYER_MAINNET_ADDRESSES.FeeRouter],
    ["LpLocker", XLAYER_MAINNET_ADDRESSES.LpLocker],
    ["TaxRouter", XLAYER_MAINNET_ADDRESSES.TaxRouter],
    ["PLATFORM_TREASURY", XLAYER_MAINNET_ADDRESSES.PLATFORM_TREASURY],
    ["WOKB", XLAYER_MAINNET_ADDRESSES.WOKB],
    ["USDC", XLAYER_MAINNET_ADDRESSES.USDC],
    ["USDG", XLAYER_MAINNET_ADDRESSES.USDG],
    ["UniswapV3Factory", XLAYER_MAINNET_ADDRESSES.UniswapV3Factory],
    ["NonfungiblePositionManager", XLAYER_MAINNET_ADDRESSES.NonfungiblePositionManager],
    ["SwapRouter02", XLAYER_MAINNET_ADDRESSES.SwapRouter02],
    ["QuoterV2", XLAYER_MAINNET_ADDRESSES.QuoterV2],
    ["Multicall3", XLAYER_MAINNET_ADDRESSES.Multicall3],
  ];

  const seen = new Set();
  for (const [label, addr] of addrEntries) {
    assert.ok(isAddress(addr), `${label} must be a valid address`);
    assert.equal(addr, getAddress(addr), `${label} must be EIP-55 checksummed`);
    const lower = addr.toLowerCase();
    assert.ok(!seen.has(lower), `Duplicate address for ${label}: ${addr}`);
    seen.add(lower);
  }
});

test("QUOTE_ASSETS exposes all 32 verified X Layer 196 quote pairs", () => {
  assert.equal(QUOTE_ASSETS.length, 32);
  assert.equal(QUOTE_ASSETS.filter((q) => q.kind === "okb").length, 1);
  assert.equal(QUOTE_ASSETS.filter((q) => q.kind === "usdc").length, 3);
  assert.equal(QUOTE_ASSETS.filter((q) => q.kind === "stock").length, 28);

  const seenAddrs = new Set();
  for (const q of QUOTE_ASSETS) {
    assert.ok(isAddress(q.address), `Quote ${q.symbol} has invalid address`);
    assert.ok(!seenAddrs.has(q.address.toLowerCase()), `Duplicate quote address ${q.symbol}`);
    seenAddrs.add(q.address.toLowerCase());
    assert.equal(q.presets.length, 3);
    assert.ok(q.presets[0].amount < q.presets[1].amount);
    assert.ok(q.presets[1].amount < q.presets[2].amount);
    assert.equal(quoteByAddress(q.address)?.symbol, q.symbol);
    assert.equal(quoteBySymbol(q.symbol)?.address, q.address);
    assert.equal(isAllowedQuote(q.address), true);
  }
  assert.equal(isAllowedQuote("0x000000000000000000000000000000000000dEaD"), false);
});

test("splitProtocolFee preserves exact 70/10/20 conservation with zero wei lost", () => {
  const cases = [
    0n,
    1n,
    2n,
    3n,
    7n,
    9n,
    10n,
    9999n,
    10_000n,
    73_508_413_501_009n, // live OKTAX3 sell tax wei
    74_502_503_041_292n, // live OKTAX3 LP fee wei
    989_299_554_201_560n, // live OKTEST LP fee wei
    10n ** 24n + 7777n,
  ];

  for (const total of cases) {
    const s = splitProtocolFee(total);
    assert.equal(s.creatorShare + s.treasuryShare + s.buybackShare, total);
    assert.equal(s.treasuryShare, (total * 1000n) / 10000n);
    assert.equal(s.buybackShare, (total * 2000n) / 10000n);
    assert.ok(s.creatorShare >= (total * 7000n) / 10000n);
  }

  // Exact live mainnet OKTAX3 sell-tax split check
  const liveSellTax = splitProtocolFee(73_508_413_501_009n);
  assert.equal(liveSellTax.creatorShare, 51_455_889_450_708n);
  assert.equal(liveSellTax.treasuryShare, 7_350_841_350_100n);
  assert.equal(liveSellTax.buybackShare, 14_701_682_700_201n);

  // Exact live mainnet OKTAX3 LP-fee split check
  const liveLpFee = splitProtocolFee(74_502_503_041_292n);
  assert.equal(liveLpFee.creatorShare, 52_151_752_128_905n);
  assert.equal(liveLpFee.treasuryShare, 7_450_250_304_129n);
  assert.equal(liveLpFee.buybackShare, 14_900_500_608_258n);
});

test("calculateExtraTax enforces 0..500 bps cap and conserves gross amount", () => {
  const { tax, net } = calculateExtraTax(2_450_280_450_033_647n, 300);
  assert.equal(tax, 73_508_413_501_009n);
  assert.equal(net, 2_376_772_036_532_638n);
  assert.equal(tax + net, 2_450_280_450_033_647n);

  assert.throws(() => calculateExtraTax(1000n, 501), RangeError);
  assert.throws(() => calculateExtraTax(1000n, -1), RangeError);
});

test("sqrtPriceX96 price and market-cap helpers roundtrip accurately for 18 and 6 decimal quotes", () => {
  // 32 OKB starting MC on 1B supply => 3.2e-8 OKB/token
  const priceOkb = 32 / 1_000_000_000;
  for (const tokenIsToken0 of [true, false]) {
    const sqrt = priceToSqrtPriceX96(priceOkb, tokenIsToken0, 18);
    const decodedPrice = sqrtPriceX96ToPrice(sqrt, tokenIsToken0, 18);
    const mc = sqrtPriceX96ToMarketCap(sqrt, tokenIsToken0, 18);
    assert.ok(Math.abs(decodedPrice - priceOkb) / priceOkb < 1e-6);
    assert.ok(Math.abs(mc - 32) / 32 < 1e-6);
  }

  // 3,000 USDC starting MC on 1B supply => 3e-6 USDC/token (6 decimals)
  const priceUsdc = 3000 / 1_000_000_000;
  for (const tokenIsToken0 of [true, false]) {
    const sqrt = priceToSqrtPriceX96(priceUsdc, tokenIsToken0, 6);
    const mc = sqrtPriceX96ToMarketCap(sqrt, tokenIsToken0, 6);
    assert.ok(Math.abs(mc - 3000) / 3000 < 1e-6);
  }
});

test("validateLaunchParams enforces all DirectLaunchFactory on-chain bounds", () => {
  const valid = validateLaunchParams({
    name: "OKPad Token",
    symbol: "OKP",
    metadataURI: "ipfs://bafybeigdyrzt",
    preset: 0,
    quote: XLAYER_MAINNET_ADDRESSES.WOKB,
    extraTaxBps: 300,
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.errors.length, 0);

  const bad = validateLaunchParams({
    name: "a".repeat(33),
    symbol: "S".repeat(13),
    metadataURI: "x".repeat(2049),
    preset: 3,
    quote: "0x000000000000000000000000000000000000dEaD",
    extraTaxBps: 501,
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 6);
});

test("calldata encoders produce valid payloads for factory, locker, fee router, and tax router", () => {
  const salt = "0x" + "11".repeat(32);
  const launchCall = encodeLaunchQuotedCall({
    name: "Test",
    symbol: "TST",
    metadataURI: "",
    preset: 1,
    salt,
    extraTaxBps: 100,
    initialOkbBuyWei: 5_000_000_000_000_000n,
  });
  assert.equal(launchCall.to, XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory);
  assert.equal(launchCall.value, 15_000_000_000_000_000n); // 0.01 launch fee + 0.005 buy
  assert.ok(launchCall.data.startsWith("0x") && launchCall.data.length > 10);

  const collectCall = encodeCollectFeesCall("0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F");
  assert.equal(collectCall.to, XLAYER_MAINNET_ADDRESSES.LpLocker);
  assert.equal(collectCall.value, 0n);

  const claimCall = encodeClaimCreatorFeesCall();
  assert.equal(claimCall.to, XLAYER_MAINNET_ADDRESSES.FeeRouter);

  const buyCall = encodeBuyWithOkbCall("0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F", 10n ** 17n, 1n);
  assert.equal(buyCall.to, XLAYER_MAINNET_ADDRESSES.TaxRouter);
  assert.equal(buyCall.value, 10n ** 17n);

  const sellCall = encodeSellForQuoteCall("0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F", 10n ** 18n, 1n);
  assert.equal(sellCall.to, XLAYER_MAINNET_ADDRESSES.TaxRouter);
  assert.equal(sellCall.value, 0n);
});

test("SDK addresses match deployments/xlayer-196.json and ABIs expose core entries", () => {
  const manifestPath = path.resolve(import.meta.dirname, "../../deployments/xlayer-196.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory.toLowerCase(), manifest.contracts.DirectLaunchFactory.toLowerCase());
  assert.equal(XLAYER_MAINNET_ADDRESSES.FeeRouter.toLowerCase(), manifest.contracts.FeeRouter.toLowerCase());
  assert.equal(XLAYER_MAINNET_ADDRESSES.LpLocker.toLowerCase(), manifest.contracts.LpLocker.toLowerCase());
  assert.equal(XLAYER_MAINNET_ADDRESSES.TaxRouter.toLowerCase(), manifest.contracts.TaxRouter.toLowerCase());
  assert.equal(XLAYER_MAINNET_ADDRESSES.PLATFORM_TREASURY.toLowerCase(), manifest.platformTreasury.toLowerCase());

  assert.ok(directLaunchFactoryAbi.some((x) => x.name === "launchQuoted"));
  assert.ok(feeRouterAbi.some((x) => x.name === "previewSplit"));
  assert.ok(lpLockerAbi.some((x) => x.name === "collectFeesForToken"));
  assert.ok(taxRouterAbi.some((x) => x.name === "sellForQuote"));
  assert.ok(launchpadTokenAbi.some((x) => x.name === "MAX_SUPPLY"));
});
