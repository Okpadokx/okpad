// Live read-only smoke test: verifies all 6 OKPad contracts on X Layer Mainnet (196)
// respond cleanly through @okpad/sdk. Uses eth_chainId, eth_getCode and eth_call only.
// Never signs or sends a transaction and never touches a private key.
//
// Set OKPAD_SKIP_LIVE=1 to skip (offline environments). Transient RPC failures are
// retried, then the fallback OKX endpoint is tried; only if both endpoints are
// unreachable is the test skipped, so RPC hiccups do not fail CI on their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  XLAYER_MAINNET_ADDRESSES as A,
  XLAYER_MAINNET_RPC_URL,
  XLAYER_MAINNET_FALLBACK_RPC_URL,
  createOkpadPublicClient,
  directLaunchFactoryAbi,
  feeRouterAbi,
  lpLockerAbi,
  taxRouterAbi,
  holderDividendFactoryAbi,
  holderDividendPoolAbi,
  getProtocolSnapshot,
  ZERO_ADDRESS,
} from "../dist/index.js";

const SIX = [
  "DirectLaunchFactory",
  "FeeRouter",
  "LpLocker",
  "TaxRouter",
  "HolderDividendFactory",
  "HolderDividendPoolImplementation",
];

async function withRetry(fn, attempts = 3) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw last;
}

async function connectLive() {
  for (const url of [XLAYER_MAINNET_RPC_URL, XLAYER_MAINNET_FALLBACK_RPC_URL]) {
    try {
      const client = createOkpadPublicClient(url);
      const chainId = await withRetry(() => client.getChainId());
      return { client, url, chainId };
    } catch {
      // try next endpoint
    }
  }
  return null;
}

test("live X Layer 196: all 6 mainnet contracts respond through @okpad/sdk (read-only)", async (t) => {
  if (process.env.OKPAD_SKIP_LIVE === "1") {
    t.skip("OKPAD_SKIP_LIVE=1");
    return;
  }
  const session = await connectLive();
  if (!session) {
    t.skip("No X Layer RPC endpoint reachable");
    return;
  }
  const { client } = session;
  assert.equal(session.chainId, 196);

  for (const name of SIX) {
    const code = await withRetry(() => client.getCode({ address: A[name] }));
    assert.ok(code && code !== "0x" && code.length > 2, name + " has no bytecode at " + A[name]);
  }

  const read = (address, abi, functionName, args) =>
    withRetry(() => client.readContract({ address, abi, functionName, ...(args ? { args } : {}) }));

  // DirectLaunchFactory
  assert.equal(await read(A.DirectLaunchFactory, directLaunchFactoryAbi, "allowedQuoteCount"), 29n);
  assert.equal(await read(A.DirectLaunchFactory, directLaunchFactoryAbi, "launchFeeOKB"), 10n ** 16n);
  assert.equal(await read(A.DirectLaunchFactory, directLaunchFactoryAbi, "TOTAL_SUPPLY"), 10n ** 27n);
  assert.ok((await read(A.DirectLaunchFactory, directLaunchFactoryAbi, "tokenCount")) >= 0n);

  // FeeRouter
  assert.equal(await read(A.FeeRouter, feeRouterAbi, "CREATOR_BPS"), 7_000n);
  assert.equal(await read(A.FeeRouter, feeRouterAbi, "TREASURY_BPS"), 1_000n);
  assert.equal(await read(A.FeeRouter, feeRouterAbi, "BUYBACK_BPS"), 2_000n);
  assert.equal(String(await read(A.FeeRouter, feeRouterAbi, "platformTreasury")).toLowerCase(), A.PLATFORM_TREASURY.toLowerCase());
  assert.equal(String(await read(A.FeeRouter, feeRouterAbi, "locker")).toLowerCase(), A.LpLocker.toLowerCase());

  // LpLocker
  assert.equal(await read(A.LpLocker, lpLockerAbi, "POOL_FEE"), 10_000);
  assert.equal(String(await read(A.LpLocker, lpLockerAbi, "factory")).toLowerCase(), A.DirectLaunchFactory.toLowerCase());

  // TaxRouter
  assert.equal(await read(A.TaxRouter, taxRouterAbi, "POOL_FEE"), 10_000);
  assert.equal(await read(A.TaxRouter, taxRouterAbi, "BPS_DENOMINATOR"), 10_000n);

  // HolderDividendFactory
  const impl = await read(A.HolderDividendFactory, holderDividendFactoryAbi, "poolImplementation");
  assert.equal(String(impl).toLowerCase(), A.HolderDividendPoolImplementation.toLowerCase());
  assert.equal(String(await read(A.HolderDividendFactory, holderDividendFactoryAbi, "feeRouter")).toLowerCase(), A.FeeRouter.toLowerCase());
  assert.equal(String(await read(A.HolderDividendFactory, holderDividendFactoryAbi, "launchFactory")).toLowerCase(), A.DirectLaunchFactory.toLowerCase());
  assert.equal(typeof (await read(A.HolderDividendFactory, holderDividendFactoryAbi, "poolCount")), "bigint");

  // HolderDividendPool implementation (uninitialized clone template)
  assert.equal(await read(A.HolderDividendPoolImplementation, holderDividendPoolAbi, "totalStaked"), 0n);
  assert.equal(String(await read(A.HolderDividendPoolImplementation, holderDividendPoolAbi, "launchToken")).toLowerCase(), ZERO_ADDRESS);

  // Combined snapshot helper
  const snap = await withRetry(() => getProtocolSnapshot(client));
  assert.equal(snap.allowedQuoteCount, 29n);
  assert.equal(snap.launchFeeOKB, 10n ** 16n);
  assert.ok(snap.totalFeesCollected >= 0n);
});
