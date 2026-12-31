#!/usr/bin/env node
/**
 * Move ownership of every ownable V1.5 and V1.6 contract from the current owner EOA to a Safe.
 *
 * Runs only against a local anvil fork of X Layer chain 196. It refuses live RPC hosts and any
 * non-anvil endpoint. Impersonates the current owner, and the Safe for two-step acceptOwnership.
 *
 *   node scripts/v16/transfer-ownership-to-safe.mjs <SAFE> --rpc http://127.0.0.1:8545
 */
import {
  ZERO,
  currentOwner,
  acceptData,
  assertAnvilFork,
  assertSafe,
  checksum,
  inspectAll,
  loadTargets,
  parseArgs,
  rpcClient,
  rpcUrlFrom,
  sameAddr,
  sendFrom,
  transferData,
} from "./safe-ownership.mjs";

function usage() {
  console.error("usage: node scripts/v16/transfer-ownership-to-safe.mjs <SAFE> --rpc http://127.0.0.1:<port>");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args._.length !== 1) {
    usage();
    process.exit(2);
  }
  const safe = checksum(args._[0]);
  const ownerNow = currentOwner();
  if (sameAddr(safe, ZERO) || sameAddr(safe, ownerNow)) {
    throw new Error("Safe address must be a contract address, not zero or the current owner");
  }
  const rpcUrl = rpcUrlFrom(args);
  const rpc = rpcClient(rpcUrl);
  await assertAnvilFork(rpc, rpcUrl);
  const threshold = await assertSafe(rpc, safe);
  console.log(`fork chain ${Number(await rpc("eth_chainId"))}  Safe ${safe}  threshold ${threshold}`);

  const targets = loadTargets();
  const before = await inspectAll(rpc, targets);
  for (const row of before) {
    if (sameAddr(row.owner, safe) && (!row.twoStep || sameAddr(row.pending, ZERO))) {
      console.log(`SKIP  V${row.version} ${row.name} already owned by the Safe`);
      continue;
    }
    if (!sameAddr(row.owner, ownerNow) && !(row.twoStep && sameAddr(row.pending, safe))) {
      throw new Error(`V${row.version} ${row.name} owner is ${row.owner}, expected ${ownerNow}`);
    }
    if (row.twoStep && row.pending && !sameAddr(row.pending, ZERO) && !sameAddr(row.pending, safe)) {
      throw new Error(`V${row.version} ${row.name} already has a pending owner ${row.pending}`);
    }
    if (sameAddr(row.owner, ownerNow) && !(row.twoStep && sameAddr(row.pending, safe))) {
      await sendFrom(rpc, ownerNow, row.address, transferData(safe));
      console.log(`SENT  V${row.version} ${row.name} transferOwnership(${safe})`);
    }
    if (row.twoStep) {
      await sendFrom(rpc, safe, row.address, acceptData());
      console.log(`SENT  V${row.version} ${row.name} acceptOwnership()`);
    }
  }

  const after = await inspectAll(rpc, targets);
  let failed = 0;
  for (const row of after) {
    const ok = sameAddr(row.owner, safe) && (!row.twoStep || sameAddr(row.pending, ZERO));
    console.log(`${ok ? "PASS" : "FAIL"}  V${row.version} ${row.name} owner=${row.owner} pending=${row.pending ?? "one-step"}`);
    if (!ok) failed++;
  }
  if (failed) {
    console.error("RESULT: FAIL");
    process.exit(1);
  }
  console.log("RESULT: PASS");
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
