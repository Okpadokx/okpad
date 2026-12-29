import test from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData } from "viem";
import {
  LAUNCH_FEE_WEI,
  QUOTE_ASSETS,
  XLAYER_MAINNET_ADDRESSES,
  buildPartnerLaunchPlan,
  createPartnerLauncher,
  derivePartnerSalt,
  directLaunchFactoryAbi,
  previewPartnerFeeSplit,
  quoteCategory,
  validatePartnerConfig,
} from "../dist/index.js";

const CREATOR = "0x1111111111111111111111111111111111111111";
const TREASURY = "0x2222222222222222222222222222222222222222";
const PREDICTED_TOKEN = "0x3333333333333333333333333333333333333333";
const PREDICTED_POOL = "0x4444444444444444444444444444444444444444";
const SALT = "0x" + "ab".repeat(32);

let predictTokenCalls = 0;
let predictPoolCalls = 0;
const resolver = {
  async predictToken(creator, name, symbol, salt) {
    predictTokenCalls++;
    assert.equal(creator.toLowerCase(), CREATOR);
    assert.ok(name.length > 0 && symbol.length > 0 && salt.length === 66);
    return PREDICTED_TOKEN;
  },
  async predictPool(token) {
    predictPoolCalls++;
    assert.equal(token.toLowerCase(), PREDICTED_TOKEN);
    return PREDICTED_POOL;
  },
};

const base = { partnerId: "partner-one", displayName: "Partner One" };

test("partner config validates against the 29 verified quotes", () => {
  const cfg = validatePartnerConfig({ ...base, defaultQuote: "USDC", allowedQuotes: ["OKB", "USDC", "wNVDAx"] });
  assert.equal(cfg.defaultQuote.symbol, "USDC");
  assert.equal(cfg.allowedQuotes.length, 3);
  assert.equal(validatePartnerConfig(base).allowedQuotes.length, 29);
  assert.equal(QUOTE_ASSETS.length, 29);
});

test("partner config rejects unverified quotes, bad ids, and zero addresses", () => {
  assert.throws(() => validatePartnerConfig({ ...base, defaultQuote: "DOGE" }), /not one of the 29/);
  assert.throws(() => validatePartnerConfig({ ...base, allowedQuotes: ["OKB", "0x000000000000000000000000000000000000dEaD"] }), /not one of the 29/);
  assert.throws(() => validatePartnerConfig({ ...base, defaultQuote: "USDC", allowedQuotes: ["OKB"] }), /not in the partner allowedQuotes/);
  assert.throws(() => validatePartnerConfig({ ...base, partnerId: "bad id!" }), /partnerId/);
  assert.throws(() => validatePartnerConfig({ ...base, displayName: " " }), /displayName/);
  assert.throws(() => validatePartnerConfig({ ...base, partnerTreasury: XLAYER_MAINNET_ADDRESSES.WOKB.replace(/.$/, "") }), /partnerTreasury/);
  assert.throws(
    () => validatePartnerConfig({ ...base, feeRecipient: "0x0000000000000000000000000000000000000000" }),
    /zero address/,
  );
  assert.throws(() => validatePartnerConfig({ ...base, defaultHolderDividends: "yes" }), /boolean/);
});

test("quote categories partition all 29 quotes", () => {
  const counts = { native: 0, stable: 0, bluechip: 0, xstock: 0 };
  for (const q of QUOTE_ASSETS) counts[quoteCategory(q)]++;
  assert.deepEqual(counts, { native: 1, stable: 3, bluechip: 3, xstock: 22 });
  const launcher = createPartnerLauncher(base, { resolver });
  assert.equal(launcher.listQuotes("stable").length, 3);
  assert.equal(launcher.listQuotes().length, 29);
});

test("plain OKB launch encodes DirectLaunchFactory.launch with 0.01 OKB fee to creator", async () => {
  const plan = await buildPartnerLaunchPlan(base, { name: "Alpha", symbol: "ALPHA", creator: CREATOR, salt: SALT }, { resolver });
  assert.equal(plan.method, "launch");
  assert.equal(plan.tx.to, XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory);
  assert.equal(plan.tx.value, LAUNCH_FEE_WEI);
  assert.equal(plan.tx.chainId, 196);
  assert.equal(plan.feeRecipient.toLowerCase(), CREATOR);
  assert.equal(plan.feeRecipientSource, "creator");
  assert.equal(plan.holderDividendsEnabled, false);
  assert.equal(plan.creatorShareRouting.creatorWalletBps, 7000);
  assert.equal(plan.creatorShareRouting.holderDividendBps, 0);
  const decoded = decodeFunctionData({ abi: directLaunchFactoryAbi, data: plan.tx.data });
  assert.equal(decoded.functionName, "launch");
  assert.equal(decoded.args[0], "Alpha");
  assert.equal(decoded.args[3].toLowerCase(), CREATOR);
  assert.equal(plan.startingMarketCap.amount, 32n * 10n ** 18n);
});

test("partner treasury and feeRecipient precedence when dividends are off", async () => {
  const t = await buildPartnerLaunchPlan({ ...base, partnerTreasury: TREASURY }, { name: "A", symbol: "A", creator: CREATOR }, { resolver });
  assert.equal(t.feeRecipient.toLowerCase(), TREASURY);
  assert.equal(t.feeRecipientSource, "partner-treasury");
  const r = await buildPartnerLaunchPlan(
    { ...base, partnerTreasury: TREASURY },
    { name: "A", symbol: "A", creator: CREATOR, feeRecipient: PREDICTED_TOKEN },
    { resolver },
  );
  assert.equal(r.feeRecipient.toLowerCase(), PREDICTED_TOKEN);
  assert.equal(r.feeRecipientSource, "request");
});

test("non-OKB quote or tax uses launchQuoted and enforces tax cap and partner filter", async () => {
  const plan = await buildPartnerLaunchPlan(
    { ...base, allowedQuotes: ["OKB", "USDC"] },
    { name: "Beta", symbol: "BETA", creator: CREATOR, quote: "USDC", preset: 1, extraTaxBps: 300, salt: SALT, quoteBuyAmount: 5_000_000n },
    { resolver },
  );
  assert.equal(plan.method, "launchQuoted");
  assert.equal(plan.tx.value, LAUNCH_FEE_WEI);
  assert.equal(plan.quote.category, "stable");
  const decoded = decodeFunctionData({ abi: directLaunchFactoryAbi, data: plan.tx.data });
  assert.equal(decoded.functionName, "launchQuoted");
  assert.equal(decoded.args[7].toLowerCase(), XLAYER_MAINNET_ADDRESSES.USDC.toLowerCase());
  assert.equal(decoded.args[8], 300);
  assert.equal(decoded.args[9], 5_000_000n);

  await assert.rejects(
    buildPartnerLaunchPlan(base, { name: "B", symbol: "B", creator: CREATOR, extraTaxBps: 501 }, { resolver }),
    /extraTaxBps/,
  );
  await assert.rejects(
    buildPartnerLaunchPlan({ ...base, allowedQuotes: ["OKB"] }, { name: "B", symbol: "B", creator: CREATOR, quote: "USDC" }, { resolver }),
    /not enabled for partner/,
  );
  await assert.rejects(
    buildPartnerLaunchPlan(base, { name: "B", symbol: "B", creator: CREATOR, quote: "USDC", initialOkbBuyWei: 1n }, { resolver }),
    /initialOkbBuyWei/,
  );
  await assert.rejects(
    buildPartnerLaunchPlan(base, { name: "", symbol: "B", creator: CREATOR }, { resolver }),
    /name must not be empty/,
  );
});

test("OKB initial buy is added on top of the launch fee", async () => {
  const plan = await buildPartnerLaunchPlan(
    base,
    { name: "G", symbol: "G", creator: CREATOR, initialOkbBuyWei: 10n ** 18n },
    { resolver },
  );
  assert.equal(plan.tx.value, LAUNCH_FEE_WEI + 10n ** 18n);
});

test("binary Holder Dividends routes 100% of the 70% creator share to the predicted pool", async () => {
  predictTokenCalls = 0;
  predictPoolCalls = 0;
  const plan = await buildPartnerLaunchPlan(
    { ...base, defaultHolderDividends: true, partnerTreasury: TREASURY },
    { name: "Div", symbol: "DIV", creator: CREATOR, salt: SALT },
    { resolver },
  );
  assert.equal(plan.holderDividendsEnabled, true);
  assert.equal(plan.feeRecipient.toLowerCase(), XLAYER_MAINNET_ADDRESSES.HolderDividendFactory.toLowerCase());
  assert.equal(plan.feeRecipientSource, "holder-dividend-pool");
  assert.equal(plan.predictedToken, PREDICTED_TOKEN);
  assert.equal(plan.predictedDividendPool, PREDICTED_POOL);
  assert.equal(plan.creatorShareRouting.holderDividendBps, 7000);
  assert.equal(plan.creatorShareRouting.creatorWalletBps, 0);
  assert.equal(predictTokenCalls, 1);
  assert.equal(predictPoolCalls, 1);
  const decoded = decodeFunctionData({ abi: directLaunchFactoryAbi, data: plan.tx.data });
  assert.equal(decoded.args[3].toLowerCase(), XLAYER_MAINNET_ADDRESSES.HolderDividendFactory.toLowerCase());

  await assert.rejects(
    buildPartnerLaunchPlan(base, { name: "Div", symbol: "DIV", creator: CREATOR, holderDividendsEnabled: true, feeRecipient: TREASURY }, { resolver }),
    /cannot be overridden/,
  );

  const off = await buildPartnerLaunchPlan(
    { ...base, defaultHolderDividends: true },
    { name: "Div", symbol: "DIV", creator: CREATOR, holderDividendsEnabled: false },
    { resolver },
  );
  assert.equal(off.holderDividendsEnabled, false);
  assert.equal(off.feeRecipient.toLowerCase(), CREATOR);
});

test("precomputed predictions skip resolver calls and salt is deterministic", async () => {
  predictTokenCalls = 0;
  predictPoolCalls = 0;
  const plan = await buildPartnerLaunchPlan(
    base,
    { name: "Pre", symbol: "PRE", creator: CREATOR, holderDividendsEnabled: true, predictedDividendPool: PREDICTED_POOL },
    { resolver },
  );
  assert.equal(plan.feeRecipient.toLowerCase(), XLAYER_MAINNET_ADDRESSES.HolderDividendFactory.toLowerCase());
  assert.equal(predictTokenCalls + predictPoolCalls, 0);
  const s1 = derivePartnerSalt("partner-one", CREATOR, "Pre", "PRE");
  const s2 = derivePartnerSalt("partner-one", CREATOR, "Pre", "PRE");
  assert.equal(s1, s2);
  assert.equal(plan.salt, s1);
  await assert.rejects(
    buildPartnerLaunchPlan(base, { name: "Pre", symbol: "PRE", creator: CREATOR, salt: "0x1234" }, { resolver }),
    /salt/,
  );
});

test("fee split preview is wei-exact and binary", () => {
  const on = previewPartnerFeeSplit(1_000_003n, true);
  assert.equal(on.creatorShareWei + on.treasuryShareWei + on.buybackShareWei, 1_000_003n);
  assert.equal(on.holderDividendsWei, on.creatorShareWei);
  assert.equal(on.creatorWalletWei, 0n);
  const off = previewPartnerFeeSplit(1_000_003n, false);
  assert.equal(off.creatorWalletWei, off.creatorShareWei);
  assert.equal(off.holderDividendsWei, 0n);
  assert.equal(off.treasuryShareWei, 100_000n);
  assert.equal(off.buybackShareWei, 200_000n);
});
