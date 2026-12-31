#!/usr/bin/env node
/**
 * Read-only check that every ownable V1.5 and V1.6 contract is owned by the given Safe.
 * Sends no transactions.
 *
 *   node scripts/v16/check-ownership-safe.mjs <SAFE> --rpc http://127.0.0.1:8545
 */
import {
  CHAIN_ID,
  ZERO,
  checksum,
  inspectAll,
  loadTargets,
  parseArgs,
  rpcClient,
  rpcUrlFrom,
  sameAddr,
} from "./safe-ownership.mjs";

function usage() {
  console.error("usage: node scripts/v16/check-ownership-safe.mjs <SAFE> --rpc <url>");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args._.length !== 1) {
    usage();
    process.exit(2);
  }
  const safe = checksum(args._[0]);
  const rpcUrl = rpcUrlFrom(args);
  if (!rpcUrl) throw new Error("set --rpc or RPC_URL");
  const rpc = rpcClient(rpcUrl);
  const chain = Number(await rpc("eth_chainId"));
  if (chain !== CHAIN_ID) throw new Error(`wrong network: ${chain}, expected ${CHAIN_ID}`);

  const rows = await inspectAll(rpc, loadTargets());
  let failed = 0;
  for (const row of rows) {
    const ownerOk = sameAddr(row.owner, safe);
    const pendingOk = !row.twoStep || sameAddr(row.pending, ZERO);
    const ok = ownerOk && pendingOk;
    console.log(
      `${ok ? "PASS" : "FAIL"}  V${row.version} ${row.name} ${row.address} owner=${row.owner}` +
        (row.twoStep ? ` pending=${row.pending}` : " one-step"),
    );
    if (!ok) failed++;
  }
  if (failed) {
    console.error(`RESULT: FAIL  ${failed} of ${rows.length} contracts are not owned by ${safe}`);
    process.exit(1);
  }
  console.log(`RESULT: PASS  ${rows.length} contracts owned by ${safe}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
