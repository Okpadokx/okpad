// Thorough surface tests for @okpad/sdk: ABI exports, calldata encoders, vanity CREATE2
// prediction math, the 29-quote registry, and X Layer Mainnet (196) address constants.
// Offline only: no network access and no signing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  decodeFunctionData,
  encodeAbiParameters,
  getAddress,
  keccak256,
  concatHex,
  toFunctionSelector,
  toHex,
  slice,
} from "viem";
import * as sdk from "../dist/index.js";

const {
  XLAYER_MAINNET_ADDRESSES: A,
  XLAYER_MAINNET_CHAIN_ID,
  XLAYER_MAINNET_RPC_URL,
  XLAYER_MAINNET_FALLBACK_RPC_URL,
  XLAYER_MAINNET_EXPLORER_URL,
  ZERO_ADDRESS,
  QUOTE_ASSETS,
  directLaunchFactoryAbi,
  feeRouterAbi,
  lpLockerAbi,
  taxRouterAbi,
  launchpadTokenAbi,
  holderDividendFactoryAbi,
  holderDividendPoolAbi,
} = sdk;

const CREATOR = "0xf9CA8656f11e9F867363fD42A737C6837244bA1A";
const TOKEN = "0x1111111111111111111111111111111111111111";
const SALT = "0x" + "01".repeat(32);
const ZERO_SALT = "0x" + "00".repeat(32);

function signature(entry) {
  const inputs = entry.inputs ?? [];
  const parts = inputs.map((i) =>
    i.type === "tuple" || i.type.startsWith("tuple")
      ? "(" + (i.components ?? []).map((c) => c.type).join(",") + ")" + i.type.slice(5)
      : i.type,
  );
  return entry.name + "(" + parts.join(",") + ")";
}

function loadAbi(name) {
  return JSON.parse(readFileSync(new URL("../../abis/" + name + ".json", import.meta.url), "utf8"));
}

// ---------------------------------------------------------------------------
// ABI exports
// ---------------------------------------------------------------------------

const ABI_EXPORTS = {
  directLaunchFactoryAbi,
  feeRouterAbi,
  lpLockerAbi,
  taxRouterAbi,
  launchpadTokenAbi,
  holderDividendFactoryAbi,
  holderDividendPoolAbi,
};

test("every SDK ABI export is a non-empty, well-formed ABI array", () => {
  for (const [name, abi] of Object.entries(ABI_EXPORTS)) {
    assert.ok(Array.isArray(abi), name + " must be an array");
    assert.ok(abi.length > 0, name + " must not be empty");
    for (const entry of abi) {
      assert.ok(["function", "event", "error", "constructor", "fallback", "receive"].includes(entry.type), name + " bad type " + entry.type);
      if (entry.type === "function") {
        assert.equal(typeof entry.name, "string", name + " function missing name");
        assert.ok(Array.isArray(entry.inputs), name + "." + entry.name + " inputs");
        assert.ok(Array.isArray(entry.outputs), name + "." + entry.name + " outputs");
        assert.ok(["view", "pure", "nonpayable", "payable"].includes(entry.stateMutability), name + "." + entry.name + " mutability");
      }
      if (entry.type === "event") {
        assert.equal(typeof entry.name, "string");
        assert.ok(entry.inputs.filter((i) => i.indexed).length <= 3 || entry.anonymous === true, name + "." + entry.name + " too many topics");
        assert.ok(entry.inputs.filter((i) => i.indexed).length <= 3, name + "." + entry.name + " >3 indexed");
      }
    }
    const fnSigs = abi.filter((e) => e.type === "function").map(signature);
    assert.equal(new Set(fnSigs).size, fnSigs.length, name + " has duplicate function signatures");
    const selectors = fnSigs.map((s) => toFunctionSelector(s));
    assert.equal(new Set(selectors).size, selectors.length, name + " has a selector collision");
  }
});

test("SDK ABIs match the Foundry ABI exports in abis/ for every shared function and event", () => {
  const pairs = [
    ["DirectLaunchFactory", directLaunchFactoryAbi],
    ["FeeRouter", feeRouterAbi],
    ["LpLocker", lpLockerAbi],
    ["TaxRouter", taxRouterAbi],
    ["LaunchpadToken", launchpadTokenAbi],
  ];
  for (const [file, abi] of pairs) {
    const exported = loadAbi(file);
    const byKey = new Map(exported.filter((e) => e.name).map((e) => [e.type + ":" + signature(e), e]));
    for (const entry of abi) {
      if (entry.type !== "function" && entry.type !== "event") continue;
      const key = entry.type + ":" + signature(entry);
      const match = byKey.get(key);
      assert.ok(match, file + " export is missing " + key);
      if (entry.type === "function") {
        assert.equal(entry.stateMutability, match.stateMutability, key + " mutability differs");
        assert.deepEqual(
          entry.outputs.map((o) => o.type),
          match.outputs.map((o) => o.type),
          key + " outputs differ",
        );
      } else {
        assert.deepEqual(
          entry.inputs.map((i) => [i.type, Boolean(i.indexed)]),
          match.inputs.map((i) => [i.type, Boolean(i.indexed)]),
          key + " event layout differs",
        );
      }
    }
  }
});

test("core protocol ABIs expose the functions the SDK encoders and readers rely on", () => {
  const has = (abi, name) => abi.some((e) => e.type === "function" && e.name === name);
  for (const fn of ["launch", "launchQuoted", "tokenCount", "allowedQuoteCount", "getTokenInfo", "launchFeeOKB"]) {
    assert.ok(has(directLaunchFactoryAbi, fn), "DirectLaunchFactory." + fn);
  }
  for (const fn of ["claimCreatorFees", "claimCreatorFeesQuote", "previewSplit", "totalFeesCollected", "mainToken"]) {
    assert.ok(has(feeRouterAbi, fn), "FeeRouter." + fn);
  }
  for (const fn of ["positionOf", "collectFeesForToken"]) assert.ok(has(lpLockerAbi, fn), "LpLocker." + fn);
  for (const fn of ["buyWithOkb", "sellForQuote"]) assert.ok(has(taxRouterAbi, fn), "TaxRouter." + fn);
  for (const fn of ["deployPool", "predictPool", "poolOf", "poolImplementation"]) assert.ok(has(holderDividendFactoryAbi, fn), "HolderDividendFactory." + fn);
  for (const fn of ["stake", "unstake", "claim", "claimAll", "claimToken", "syncRewards", "syncRewardsToken"]) {
    assert.ok(has(holderDividendPoolAbi, fn), "HolderDividendPool." + fn);
  }
  // Read helpers must be view; nothing the SDK reads should be state-changing.
  for (const [abi, fns] of [
    [directLaunchFactoryAbi, ["tokenCount", "allowedQuoteCount", "getTokenInfo"]],
    [feeRouterAbi, ["totalFeesCollected", "previewSplit"]],
    [holderDividendFactoryAbi, ["predictPool", "poolOf"]],
  ]) {
    for (const fn of fns) {
      const entry = abi.find((e) => e.type === "function" && e.name === fn);
      assert.ok(["view", "pure"].includes(entry.stateMutability), fn + " should be view");
    }
  }
});

// ---------------------------------------------------------------------------
// Calldata encoders
// ---------------------------------------------------------------------------

test("encodeLaunchQuotedCall targets DirectLaunchFactory.launchQuoted with the 0.01 OKB fee", () => {
  const payload = sdk.encodeLaunchQuotedCall({
    name: "Test Token",
    symbol: "TEST",
    metadataURI: "ipfs://meta",
    feeRecipient: CREATOR,
    preset: 1,
    salt: SALT,
    minTokensOut: 5n,
    quote: A.WOKB,
    extraTaxBps: 100,
    quoteBuyAmount: 7n,
    initialOkbBuyWei: 2n * 10n ** 16n,
  });
  assert.equal(payload.to, A.DirectLaunchFactory);
  assert.equal(payload.value, sdk.LAUNCH_FEE_WEI + 2n * 10n ** 16n);
  assert.equal(payload.data.slice(0, 10), toFunctionSelector("launchQuoted(string,string,string,address,uint8,bytes32,uint256,address,uint16,uint256)"));
  const decoded = decodeFunctionData({ abi: directLaunchFactoryAbi, data: payload.data });
  assert.equal(decoded.functionName, "launchQuoted");
  assert.deepEqual(decoded.args, ["Test Token", "TEST", "ipfs://meta", CREATOR, 1, SALT, 5n, A.WOKB, 100, 7n]);
});

test("encodeLaunchQuotedCall defaults: WOKB quote, zero fee recipient, launch fee only", () => {
  const payload = sdk.encodeLaunchQuotedCall({ name: "D", symbol: "D", metadataURI: "", preset: 0, salt: ZERO_SALT });
  assert.equal(payload.value, 10n ** 16n);
  const decoded = decodeFunctionData({ abi: directLaunchFactoryAbi, data: payload.data });
  assert.equal(decoded.args[3], ZERO_ADDRESS);
  assert.equal(String(decoded.args[7]).toLowerCase(), A.WOKB.toLowerCase());
  assert.equal(decoded.args[8], 0);
});

test("encodeLaunchQuotedCall rejects invalid params, tax above 500 bps, and OKB buys on non-OKB quotes", () => {
  assert.throws(() => sdk.encodeLaunchQuotedCall({ name: "", symbol: "X", metadataURI: "", preset: 0, salt: SALT }));
  assert.throws(() => sdk.encodeLaunchQuotedCall({ name: "X", symbol: "X", metadataURI: "", preset: 0, salt: SALT, extraTaxBps: 501 }));
  assert.throws(() => sdk.encodeLaunchQuotedCall({ name: "X", symbol: "X", metadataURI: "", preset: 3, salt: SALT }));
  assert.throws(
    () => sdk.encodeLaunchQuotedCall({ name: "X", symbol: "X", metadataURI: "", preset: 0, salt: SALT, quote: A.USDC, initialOkbBuyWei: 1n }),
    /initialOkbBuyWei must be 0/,
  );
  const usdc = sdk.encodeLaunchQuotedCall({ name: "X", symbol: "X", metadataURI: "", preset: 0, salt: SALT, quote: A.USDC, quoteBuyAmount: 3n });
  assert.equal(usdc.value, sdk.LAUNCH_FEE_WEI);
});

test("FeeRouter encoders: claimCreatorFees and claimCreatorFeesQuote", () => {
  const claim = sdk.encodeClaimCreatorFeesCall();
  assert.equal(claim.to, A.FeeRouter);
  assert.equal(claim.value, 0n);
  assert.equal(claim.data, toFunctionSelector("claimCreatorFees()"));

  const quoteClaim = sdk.encodeClaimCreatorQuoteFeesCall(A.USDC);
  assert.equal(quoteClaim.to, A.FeeRouter);
  assert.equal(quoteClaim.value, 0n);
  const decoded = decodeFunctionData({ abi: feeRouterAbi, data: quoteClaim.data });
  assert.equal(decoded.functionName, "claimCreatorFeesQuote");
  assert.equal(decoded.args[0], A.USDC);
});

test("LpLocker encoder: collectFeesForToken", () => {
  const call = sdk.encodeCollectFeesCall(TOKEN);
  assert.equal(call.to, A.LpLocker);
  assert.equal(call.value, 0n);
  const decoded = decodeFunctionData({ abi: lpLockerAbi, data: call.data });
  assert.equal(decoded.functionName, "collectFeesForToken");
  assert.equal(decoded.args[0], TOKEN);
});

test("TaxRouter encoders: buyWithOkb carries OKB value, sellForQuote carries none", () => {
  const buy = sdk.encodeBuyWithOkbCall(TOKEN, 5n * 10n ** 16n, 123n);
  assert.equal(buy.to, A.TaxRouter);
  assert.equal(buy.value, 5n * 10n ** 16n);
  const buyDecoded = decodeFunctionData({ abi: taxRouterAbi, data: buy.data });
  assert.equal(buyDecoded.functionName, "buyWithOkb");
  assert.deepEqual(buyDecoded.args, [TOKEN, 123n]);

  const sell = sdk.encodeSellForQuoteCall(TOKEN, 999n, 11n);
  assert.equal(sell.to, A.TaxRouter);
  assert.equal(sell.value, 0n);
  const sellDecoded = decodeFunctionData({ abi: taxRouterAbi, data: sell.data });
  assert.equal(sellDecoded.functionName, "sellForQuote");
  assert.deepEqual(sellDecoded.args, [TOKEN, 999n, 11n]);
});

test("HolderDividendFactory encoder: deployPool(launchToken)", () => {
  const data = sdk.encodeDeployDividendPool(TOKEN);
  assert.equal(data.slice(0, 10), toFunctionSelector("deployPool(address)"));
  const decoded = decodeFunctionData({ abi: holderDividendFactoryAbi, data });
  assert.equal(decoded.functionName, "deployPool");
  assert.equal(decoded.args[0], TOKEN);
});

test("HolderDividendPool encoders: stake, unstake, claim, claimAll, syncRewards and asset variants", () => {
  const stake = decodeFunctionData({ abi: holderDividendPoolAbi, data: sdk.encodeStakeDividendTokens(42n) });
  assert.equal(stake.functionName, "stake");
  assert.equal(stake.args[0], 42n);
  const unstake = decodeFunctionData({ abi: holderDividendPoolAbi, data: sdk.encodeUnstakeDividendTokens(43n) });
  assert.equal(unstake.functionName, "unstake");
  assert.equal(unstake.args[0], 43n);
  assert.equal(sdk.encodeClaimDividends(), toFunctionSelector("claim()"));
  assert.equal(sdk.encodeClaimAllDividends(), toFunctionSelector("claimAll()"));
  assert.equal(sdk.encodeSyncDividendRewards(), toFunctionSelector("syncRewards()"));

  assert.equal(sdk.encodeStakeCalldata(1n), sdk.encodeStakeDividendTokens(1n));
  assert.equal(sdk.encodeUnstakeCalldata(1n), sdk.encodeUnstakeDividendTokens(1n));
  assert.throws(() => sdk.encodeStakeCalldata(0n), RangeError);
  assert.throws(() => sdk.encodeUnstakeCalldata(0n), RangeError);
  assert.throws(() => sdk.encodeStakeCalldata(-1n), RangeError);

  assert.equal(sdk.encodeClaimDividendsCalldata(), sdk.encodeClaimDividends());
  assert.equal(sdk.encodeClaimDividendsCalldata(ZERO_ADDRESS), sdk.encodeClaimDividends());
  const claimToken = decodeFunctionData({ abi: holderDividendPoolAbi, data: sdk.encodeClaimDividendsCalldata(A.USDC.toLowerCase()) });
  assert.equal(claimToken.functionName, "claimToken");
  assert.equal(claimToken.args[0], A.USDC);

  assert.equal(sdk.encodeSyncRewardsCalldata(), sdk.encodeSyncDividendRewards());
  const syncToken = decodeFunctionData({ abi: holderDividendPoolAbi, data: sdk.encodeSyncRewardsCalldata(A.USDG) });
  assert.equal(syncToken.functionName, "syncRewardsToken");
  assert.equal(syncToken.args[0], A.USDG);
  assert.throws(() => sdk.encodeClaimDividendsCalldata("0xnotanaddress"));
});

// ---------------------------------------------------------------------------
// Vanity CREATE2 prediction math
// ---------------------------------------------------------------------------

test("computeCreate2Address equals the EIP-1014 formula computed independently", () => {
  for (const nonce of [0n, 1n, 255n, 2n ** 200n]) {
    const salt = toHex(nonce, { size: 32 });
    const initCodeHash = keccak256(toHex("init" + nonce));
    const expected = getAddress(slice(keccak256(concatHex(["0xff", A.DirectLaunchFactory, salt, initCodeHash])), 12));
    assert.equal(sdk.computeCreate2Address(A.DirectLaunchFactory, salt, initCodeHash), expected);
  }
  assert.throws(() => sdk.computeCreate2Address("0x1234", ZERO_SALT, ZERO_SALT));
  assert.throws(() => sdk.computeCreate2Address(A.DirectLaunchFactory, "0x01", ZERO_SALT));
  assert.throws(() => sdk.computeCreate2Address(A.DirectLaunchFactory, ZERO_SALT, "0x01"));
});

test("computeDirectLaunchDeploySalt equals keccak256(abi.encode(creator, userSalt, launchNonce))", () => {
  for (const nonce of [0n, 1n, 6n, 2n ** 64n]) {
    const expected = keccak256(
      encodeAbiParameters(
        [{ type: "address" }, { type: "bytes32" }, { type: "uint256" }],
        [CREATOR, SALT, nonce],
      ),
    );
    assert.equal(sdk.computeDirectLaunchDeploySalt(CREATOR, SALT, nonce), expected);
  }
  // Different nonce, creator, or user salt must change the deploy salt.
  const base = sdk.computeDirectLaunchDeploySalt(CREATOR, SALT, 0n);
  assert.notEqual(sdk.computeDirectLaunchDeploySalt(CREATOR, SALT, 1n), base);
  assert.notEqual(sdk.computeDirectLaunchDeploySalt(TOKEN, SALT, 0n), base);
  assert.notEqual(sdk.computeDirectLaunchDeploySalt(CREATOR, ZERO_SALT, 0n), base);
  assert.throws(() => sdk.computeDirectLaunchDeploySalt(CREATOR, SALT, -1n));
});

test("computeLaunchTokenInitCodeHash is keccak256(creationCode ++ abi.encode(name, symbol, factory))", () => {
  const expected = keccak256(
    concatHex([
      sdk.LAUNCHPAD_TOKEN_CREATION_CODE,
      encodeAbiParameters([{ type: "string" }, { type: "string" }, { type: "address" }], ["Vanity", "VAN", A.DirectLaunchFactory]),
    ]),
  );
  assert.equal(sdk.computeLaunchTokenInitCodeHash("Vanity", "VAN", A.DirectLaunchFactory), expected);
  assert.notEqual(
    sdk.computeLaunchTokenInitCodeHash("Vanity2", "VAN", A.DirectLaunchFactory),
    sdk.computeLaunchTokenInitCodeHash("Vanity", "VAN", A.DirectLaunchFactory),
  );
  assert.match(sdk.LAUNCHPAD_TOKEN_CREATION_CODE, /^0x6080604052/);
});

test("mined vanity salts predict the same address through deploy-salt transform and CREATE2", () => {
  const initCodeHash = sdk.computeLaunchTokenInitCodeHash("Mine", "MINE", A.DirectLaunchFactory);
  const transformSalt = (userSalt) => sdk.computeDirectLaunchDeploySalt(CREATOR, userSalt, 0n);
  const result = sdk.mineVanitySalt({
    deployer: A.DirectLaunchFactory,
    initCodeHash,
    suffix: "ab",
    transformSalt,
    maxIterations: 50_000,
  });
  assert.equal(result.found, true);
  const effective = transformSalt(result.salt);
  assert.equal(result.address, sdk.computeCreate2Address(A.DirectLaunchFactory, effective, initCodeHash));
  assert.ok(result.address.toLowerCase().endsWith("ab"));
  assert.ok(result.iterations >= 1 && result.iterations <= 50_000);
});

test("normalizeVanityHex strips 0x, keeps case, and enforces hex-only and length limits", () => {
  assert.equal(sdk.normalizeVanityHex("0xAbC", "prefix"), "AbC");
  assert.equal(sdk.normalizeVanityHex(undefined, "prefix"), "");
  assert.equal(sdk.normalizeVanityHex("", "suffix"), "");
  assert.throws(() => sdk.normalizeVanityHex("xyz", "prefix"));
  assert.throws(() => sdk.normalizeVanityHex("1234567", "suffix"));
  assert.equal(sdk.MAX_VANITY_HEX_LENGTH, 6);
});

// ---------------------------------------------------------------------------
// Quote asset registry
// ---------------------------------------------------------------------------

test("QUOTE_ASSETS has exactly 29 quotes with EIP-55 checksums and no duplicates", () => {
  assert.equal(QUOTE_ASSETS.length, 29);
  const addresses = QUOTE_ASSETS.map((q) => q.address);
  for (const address of addresses) {
    assert.match(address, /^0x[0-9a-fA-F]{40}$/);
    assert.equal(address, getAddress(address), address + " is not EIP-55 checksummed");
    assert.notEqual(address, ZERO_ADDRESS);
  }
  assert.equal(new Set(addresses.map((a) => a.toLowerCase())).size, 29, "duplicate quote address");
  assert.equal(new Set(QUOTE_ASSETS.map((q) => q.symbol.toLowerCase())).size, 29, "duplicate quote symbol");
  assert.equal(new Set(QUOTE_ASSETS.map((q) => q.id.toLowerCase())).size, 29, "duplicate quote id");
});

test("every quote has valid decimals, kind, three ascending presets, and consistent lookups", () => {
  for (const q of QUOTE_ASSETS) {
    assert.ok([6, 8, 9, 18].includes(q.decimals), q.symbol + " decimals " + q.decimals);
    assert.ok(["okb", "usdc", "stock"].includes(q.kind), q.symbol + " kind " + q.kind);
    assert.equal(q.presets.length, 3, q.symbol + " presets");
    q.presets.forEach((p, i) => {
      assert.equal(p.id, i);
      assert.equal(typeof p.amount, "bigint");
      assert.ok(p.amount > 0n, q.symbol + " preset " + i + " must be positive");
    });
    assert.ok(q.presets[0].amount < q.presets[1].amount && q.presets[1].amount < q.presets[2].amount, q.symbol + " presets ascending");
    if (q.kind === "stock") {
      assert.ok(q.hop, q.symbol + " stock quote needs a hop");
      assert.equal(q.hop.token, getAddress(q.hop.token));
    }
    assert.equal(sdk.quoteByAddress(q.address.toLowerCase()), q);
    assert.equal(sdk.quoteByAddress(q.address.toUpperCase().replace("0X", "0x")), q);
    assert.equal(sdk.quoteBySymbol(q.symbol.toUpperCase()), q);
    assert.equal(sdk.isAllowedQuote(q.address), true);
  }
  assert.equal(sdk.quoteByAddress(TOKEN), undefined);
  assert.equal(sdk.quoteByAddress(null), undefined);
  assert.equal(sdk.quoteBySymbol("NOPE"), undefined);
  assert.equal(sdk.isAllowedQuote(undefined), false);
  assert.equal(QUOTE_ASSETS.find((q) => q.symbol === "OKB").address, A.WOKB);
  assert.equal(QUOTE_ASSETS.find((q) => q.symbol === "USDC").decimals, 6);
});

test("quote registry matches deployments/xlayer-196-quotes.json address for address", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../deployments/xlayer-196-quotes.json", import.meta.url), "utf8"));
  const list = Array.isArray(manifest) ? manifest : manifest.quotes ?? manifest.quoteAssets ?? Object.values(manifest).find(Array.isArray);
  assert.ok(Array.isArray(list), "manifest quote list");
  const manifestAddrs = new Set(list.map((q) => String(q.address ?? q.quote ?? q).toLowerCase()));
  assert.equal(manifestAddrs.size, 29);
  for (const q of QUOTE_ASSETS) assert.ok(manifestAddrs.has(q.address.toLowerCase()), q.symbol + " missing from manifest");
});

// ---------------------------------------------------------------------------
// Address and config constants
// ---------------------------------------------------------------------------

test("X Layer 196 constants: chain id, RPC URLs, explorer, and checksummed distinct addresses", () => {
  assert.equal(XLAYER_MAINNET_CHAIN_ID, 196);
  assert.equal(A.chainId, 196);
  assert.equal(XLAYER_MAINNET_RPC_URL, "https://rpc.xlayer.tech");
  assert.equal(XLAYER_MAINNET_FALLBACK_RPC_URL, "https://xlayerrpc.okx.com");
  assert.match(XLAYER_MAINNET_EXPLORER_URL, /^https:\/\//);
  assert.equal(sdk.xlayerMainnet.id, 196);
  assert.equal(sdk.xlayerMainnet.nativeCurrency.symbol, "OKB");
  assert.equal(A.deployBlock, 79_743_789n);

  const protocol = ["DirectLaunchFactory", "FeeRouter", "LpLocker", "TaxRouter", "HolderDividendFactory", "HolderDividendPoolImplementation"];
  const seen = new Set();
  for (const [key, value] of Object.entries(A)) {
    if (typeof value !== "string" || !value.startsWith("0x")) continue;
    assert.equal(value, getAddress(value), key + " is not EIP-55 checksummed");
    assert.notEqual(value, ZERO_ADDRESS, key + " is zero");
  }
  for (const key of protocol) {
    const lower = A[key].toLowerCase();
    assert.ok(!seen.has(lower), key + " duplicates another protocol address");
    seen.add(lower);
  }
  assert.equal(A.mainToken, null);
  assert.equal(sdk.explorerAddressUrl(A.FeeRouter), XLAYER_MAINNET_EXPLORER_URL + "/address/" + A.FeeRouter);
  assert.equal(sdk.explorerTxUrl("0xabc"), XLAYER_MAINNET_EXPLORER_URL + "/tx/0xabc");
  assert.equal(sdk.explorerTokenUrl(A.WOKB), XLAYER_MAINNET_EXPLORER_URL + "/token/" + A.WOKB);
});

test("protocol constants: 70/10/20 split, 1% pool fee, 500 bps tax cap, 1B supply, 0.01 OKB launch fee", () => {
  assert.equal(sdk.CREATOR_BPS + sdk.TREASURY_BPS + sdk.BUYBACK_BPS, sdk.BPS_DENOMINATOR);
  assert.deepEqual([sdk.CREATOR_BPS, sdk.TREASURY_BPS, sdk.BUYBACK_BPS], [7_000n, 1_000n, 2_000n]);
  assert.equal(sdk.POOL_FEE_TIER, 10_000);
  assert.equal(sdk.MAX_EXTRA_TAX_BPS, 500);
  assert.equal(sdk.TOKEN_TOTAL_SUPPLY, 10n ** 27n);
  assert.equal(sdk.TOKEN_DECIMALS, 18);
  assert.equal(sdk.LAUNCH_FEE_WEI, 10n ** 16n);
  assert.equal(sdk.DIVIDEND_ACC_PRECISION, 10n ** 27n);
  assert.equal(sdk.DIVIDEND_NATIVE_ASSET, ZERO_ADDRESS);
});
