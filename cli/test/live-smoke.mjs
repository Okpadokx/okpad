#!/usr/bin/env node
// Live read-only smoke test against X Layer Mainnet (chain 196).
// Runs the built CLI, checks JSON output against direct RPC reads, and never signs or sends a transaction.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createPublicClient, http } from "viem";
import { XLAYER_MAINNET_ADDRESSES as A, XLAYER_MAINNET_RPC_URL, directLaunchFactoryAbi, feeRouterAbi, xlayerMainnet } from "@okpad/sdk";

const bin = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const client = createPublicClient({ chain: xlayerMainnet, transport: http(XLAYER_MAINNET_RPC_URL) });
let failures = 0;

function cli(args) {
  const res = spawnSync(process.execPath, [bin, ...args, "--json"], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`okpad ${args.join(" ")} exited ${res.status}: ${res.stdout}${res.stderr}`);
  return JSON.parse(res.stdout);
}

function check(label, actual, expected) {
  const ok = String(actual).toLowerCase() === String(expected).toLowerCase();
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}: cli=${actual} rpc=${expected}`);
}

const chainId = await client.getChainId();
check("chainId", chainId, 196);

const quotes = cli(["quotes"]);
const quoteCount = await client.readContract({ address: A.DirectLaunchFactory, abi: directLaunchFactoryAbi, functionName: "allowedQuoteCount" });
check("quotes.allowedQuoteCount", quotes.allowedQuoteCount, quoteCount);
check("quotes.enabledCount", quotes.enabledCount, quoteCount);
console.log(`      quotes: ${quotes.quotes.map((q) => q.symbol ?? q.address).join(", ")}`);

const tokens = cli(["tokens"]);
const tokenCount = await client.readContract({ address: A.DirectLaunchFactory, abi: directLaunchFactoryAbi, functionName: "tokenCount" });
check("tokens.tokenCount", tokens.tokenCount, tokenCount);
for (const t of tokens.tokens) {
  const onchain = await client.readContract({ address: A.DirectLaunchFactory, abi: directLaunchFactoryAbi, functionName: "tokenAt", args: [BigInt(t.index)] });
  check(`tokens[#${t.index} ${t.symbol}] address`, t.token, onchain);
  console.log(`      #${t.index} ${t.symbol} ${t.token} quote=${t.quote.symbol} tax=${t.extraTaxBps}bps lpLocked=${t.lpLocked}`);
}

const limited = cli(["tokens", "--limit", "2"]);
check("tokens --limit 2 returned", limited.returned, Math.min(2, Number(tokenCount)));

const fee = cli(["fee-router"]);
for (const [field, fn] of [
  ["creatorBps", "CREATOR_BPS"],
  ["treasuryBps", "TREASURY_BPS"],
  ["buybackBps", "BUYBACK_BPS"],
]) {
  const v = await client.readContract({ address: A.FeeRouter, abi: feeRouterAbi, functionName: fn });
  check(`fee-router.splits.${field}`, fee.splits[field], v);
}
const pending = await client.readContract({ address: A.FeeRouter, abi: feeRouterAbi, functionName: "pendingBuybackOKB" });
check("fee-router.buybackReserve.pendingBuybackOKB", fee.buybackReserve.pendingBuybackOKB, pending);
const mainLocked = await client.readContract({ address: A.FeeRouter, abi: feeRouterAbi, functionName: "mainTokenLocked" });
check("fee-router.mainToken.locked", fee.mainToken.locked, mainLocked);
console.log(`      mainToken status=${fee.mainToken.status}; buyback: ${fee.buybackReserve.status}`);

if (tokens.tokens.length > 0) {
  const first = tokens.tokens[0].token;
  const one = cli(["token", first]);
  check("token.pool", one.pool.address, (await client.readContract({ address: A.DirectLaunchFactory, abi: directLaunchFactoryAbi, functionName: "getTokenInfo", args: [first] })).pool);
  const div = cli(["dividends", first]);
  console.log(`      dividends ${first}: enabled=${div.holderDividendsEnabled} deployed=${div.poolDeployed} predicted=${div.predictedPool}`);
}

const dry = cli(["launch", "--dry-run", "--name", "Smoke Test", "--symbol", "SMOKE", "--check-live"]);
check("launch dry-run target", dry.transaction.to, A.DirectLaunchFactory);
check("launch dry-run signed", dry.signed, false);
console.log(`      dry-run value=${dry.transaction.value} wei, calldata ${dry.transaction.data.length / 2 - 1} bytes`);

console.log(failures === 0 ? "\nLive smoke test: all checks passed" : `\nLive smoke test: ${failures} check(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
