#!/usr/bin/env node
/**
 * Read-only check of the ML-DSA-65 verifier precompile that BurnMapCommand relies on. Sends eth_call requests only: no
 * key, no transaction. Uses the signed orders of the contract tests, so no library is needed.
 *
 *   node scripts/burn-map/check-verifier.mjs [--rpc https://rpc.xlayer.tech] [--chain-id 196] [--command 0x...]
 *
 * With --command it also compares the order hash of a deployed BurnMapCommand with an encoding made here.
 * Exit code 0: every answer is as expected. 1: something differs, so do not deploy or use BurnMapCommand. 2: no answer.
 */
import { orders, VERIFIER, verifierCases } from "./verifier-cases.mjs";

const option = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const rpc = option("--rpc", "https://rpc.xlayer.tech");
const wantedChain = Number(option("--chain-id", "196"));

let id = 0;
async function call(method, params) {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}
const bare = (h) => h.slice(2);

let failed = 0;
function report(name, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${got === "0x" ? "no data (precompile not active here)" : got}, expected ${want}`}`);
}

try {
  const chain = Number(await call("eth_chainId", []));
  if (chain !== wantedChain) throw new Error(`expected chain ${wantedChain}, got ${chain}`);
  console.log(`chain ${chain}, block ${Number(await call("eth_blockNumber", []))}`);
  for (const [name, data, want] of verifierCases) report(name, await call("eth_call", [{ to: VERIFIER, data }, "latest"]), want);

  const from = "0x" + "11".repeat(20);
  const gas = Number(await call("eth_estimateGas", [{ from, to: VERIFIER, data: verifierCases[0][1] }]).catch(() => NaN));
  console.log(`gas estimate of one check with its call data: ${Number.isNaN(gas) ? "not available" : gas}`);

  const command = option("--command", null);
  if (command) {
    const word = (v) => BigInt(v).toString(16).padStart(64, "0");
    // orderHash(uint256,uint16,uint256,uint256,uint64,uint256) and ORDER_DOMAIN()
    const o = orders.first;
    const args = [o.id, o.tile, o.spend, o.minCoinsOut, o.nonce, o.deadline].map(word).join("");
    const domain = await call("eth_call", [{ to: command, data: "0x6f25781f" }, "latest"]);
    const packed = "0x" + bare(domain) + [chain, command, o.id, o.tile, o.spend, o.minCoinsOut, o.nonce, o.deadline].map(word).join("");
    const want = await call("web3_sha3", [packed]).catch(() => null);
    if (want === null) console.log("skip order hash: this RPC does not offer web3_sha3");
    else report("order hash of the deployed contract", await call("eth_call", [{ to: command, data: "0xe122e937" + args }, "latest"]), want);
  }
} catch (error) {
  console.error(`No result: ${error.message}${error.cause ? ` (${error.cause.message ?? error.cause.code})` : ""}`);
  process.exit(2);
}
console.log(failed ? `${failed} check(s) FAILED` : "The verifier answers as BurnMapCommand expects.");
process.exit(failed ? 1 : 0);
