/**
 * Read-only V1.6 spend accounting.
 *
 * Rebuilds deploy + live-test cost from receipts and balance deltas.
 * The pass/fail result is computed from those numbers. Nothing here sends a transaction.
 */
import fs from "node:fs";

export function formatOkb(wei) {
  const n = BigInt(wei);
  const neg = n < 0n;
  const v = neg ? -n : n;
  const s = v.toString().padStart(19, "0");
  const whole = s.slice(0, -18).replace(/^0+(?=\d)/, "") || "0";
  const frac = s.slice(-18).replace(/0+$/, "");
  return (neg ? "-" : "") + whole + (frac ? "." + frac : "");
}

export function loadFixture(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function lower(a) {
  return String(a || "").toLowerCase();
}

function feeOf(tx) {
  return BigInt(tx.gasUsed) * BigInt(tx.effectiveGasPrice);
}

function walletName(wallets, addr) {
  const a = lower(addr);
  for (const [name, value] of Object.entries(wallets)) {
    if (lower(value) === a) return name;
  }
  return null;
}

/**
 * @param {object} input
 * @param {Record<string,string>} input.wallets
 * @param {object[]} input.transactions
 * @param {{start: Record<string,string>, end: Record<string,string>}} input.balances
 * @param {{start: Record<string,number>, end: Record<string,number>}} [input.nonces]
 * @param {{wallet:string, amountWei:string, hash?:string}[]} [input.externalInflows]
 * @param {{hash:string, reason?:string}[]} [input.excludeFromNet]
 * @param {string} input.budgetWei
 */
export function accountSpend(input) {
  const wallets = input.wallets;
  const names = Object.keys(wallets);
  const group = new Set(names.map((n) => lower(wallets[n])));
  const exclude = new Set((input.excludeFromNet || []).map((x) => lower(x.hash)));
  const budgetWei = BigInt(input.budgetWei);
  const txs = input.transactions || [];

  const per = {};
  for (const name of names) {
    per[name] = {
      address: lower(wallets[name]),
      txCount: 0,
      gasWei: 0n,
      valueSentWei: 0n,
      directInWei: 0n,
      hashes: [],
    };
  }

  const internalTransfers = [];
  const reconcileErrors = [];

  for (const tx of txs) {
    const fromName = walletName(wallets, tx.from);
    const toName = walletName(wallets, tx.to);
    const value = BigInt(tx.valueWei || 0);
    const fee = feeOf(tx);
    if (fromName) {
      per[fromName].txCount += 1;
      per[fromName].gasWei += fee;
      per[fromName].valueSentWei += value;
      per[fromName].hashes.push(tx.hash);
    }
    if (toName) per[toName].directInWei += value;
    if (fromName && toName) {
      internalTransfers.push({
        hash: tx.hash,
        block: tx.block,
        from: fromName,
        to: toName,
        valueWei: value.toString(),
      });
    }
  }

  if (input.nonces) {
    for (const name of names) {
      const expected = Number(input.nonces.end[name]) - Number(input.nonces.start[name]);
      if (expected !== per[name].txCount) {
        reconcileErrors.push(`${name} outgoing count ${per[name].txCount} != nonce delta ${expected}`);
      }
    }
  }

  const impliedOtherIn = {};
  for (const name of names) {
    const start = BigInt(input.balances.start[name]);
    const end = BigInt(input.balances.end[name]);
    const implied = end - start - per[name].directInWei + per[name].valueSentWei + per[name].gasWei;
    impliedOtherIn[name] = implied;
    if (implied < 0n) {
      reconcileErrors.push(`${name} implied other-in is negative (${implied})`);
    }
    per[name].startWei = start.toString();
    per[name].endWei = end.toString();
    per[name].deltaWei = (end - start).toString();
    per[name].impliedOtherInWei = implied.toString();
    if (input.expectedImpliedOtherIn && input.expectedImpliedOtherIn[name] !== undefined) {
      if (implied !== BigInt(input.expectedImpliedOtherIn[name])) {
        reconcileErrors.push(`${name} implied other-in ${implied} != expected ${input.expectedImpliedOtherIn[name]}`);
      }
    }
  }

  // Independent checks that do not reuse the residual as its own proof.
  if (per.keeper && impliedOtherIn.keeper !== 0n) {
    reconcileErrors.push(`keeper implied other-in ${impliedOtherIn.keeper} != 0`);
  }
  if (per.treasury) {
    const treasuryDelta = BigInt(input.balances.end.treasury) - BigInt(input.balances.start.treasury);
    if (per.treasury.txCount !== 0) {
      reconcileErrors.push(`treasury sent ${per.treasury.txCount} transactions`);
    }
    if (impliedOtherIn.treasury !== treasuryDelta) {
      reconcileErrors.push(`treasury implied other-in ${impliedOtherIn.treasury} != balance delta ${treasuryDelta}`);
    }
  }

  const externalInflows = input.externalInflows || [];
  let externalInWei = 0n;
  for (const flow of externalInflows) {
    externalInWei += BigInt(flow.amountWei);
    const wallet = flow.wallet;
    if (!per[wallet]) {
      reconcileErrors.push(`external inflow names unknown wallet ${wallet}`);
      continue;
    }
    // The inflow is part of impliedOtherIn. It must not exceed that remainder.
    if (BigInt(flow.amountWei) > impliedOtherIn[wallet]) {
      reconcileErrors.push(`${wallet} external inflow ${flow.amountWei} exceeds implied other-in ${impliedOtherIn[wallet]}`);
    }
  }
  if (per.deployer) {
    let deployerExternal = 0n;
    for (const flow of externalInflows) {
      if (flow.wallet === "deployer") deployerExternal += BigInt(flow.amountWei);
    }
    if (impliedOtherIn.deployer !== deployerExternal) {
      reconcileErrors.push(`deployer implied other-in ${impliedOtherIn.deployer} != external inflow ${deployerExternal}`);
    }
  }

  let excludedFeeWei = 0n;
  const excluded = [];
  for (const tx of txs) {
    if (!exclude.has(lower(tx.hash))) continue;
    const fee = feeOf(tx);
    excludedFeeWei += fee;
    excluded.push({ hash: tx.hash, feeWei: fee.toString(), from: walletName(wallets, tx.from) });
  }
  for (const item of input.excludeFromNet || []) {
    if (!excluded.some((e) => lower(e.hash) === lower(item.hash))) {
      reconcileErrors.push(`excluded hash ${item.hash} was not found in the window`);
    }
  }

  const testWallets = ["deployer", "user", "keeper"].filter((n) => per[n]);
  let startTotal = 0n;
  let endTotal = 0n;
  for (const name of testWallets) {
    startTotal += BigInt(input.balances.start[name]);
    endTotal += BigInt(input.balances.end[name]);
  }
  const netSpentWei = startTotal + externalInWei - endTotal - excludedFeeWei;

  let totalGasWei = 0n;
  let valueLeftGroupWei = 0n;
  for (const name of names) totalGasWei += per[name].gasWei;
  for (const tx of txs) {
    if (group.has(lower(tx.from)) && !group.has(lower(tx.to))) {
      valueLeftGroupWei += BigInt(tx.valueWei || 0);
    }
  }

  const treasuryGainWei = per.treasury
    ? BigInt(input.balances.end.treasury) - BigInt(input.balances.start.treasury)
    : 0n;

  const reconciled = reconcileErrors.length === 0;
  const underBudget = netSpentWei < budgetWei;
  const result = reconciled && underBudget && netSpentWei >= 0n ? "PASS" : "FAIL";

  const walletsOut = {};
  for (const name of names) {
    walletsOut[name] = {
      address: per[name].address,
      txCount: per[name].txCount,
      gasWei: per[name].gasWei.toString(),
      gasOkb: formatOkb(per[name].gasWei),
      valueSentWei: per[name].valueSentWei.toString(),
      valueSentOkb: formatOkb(per[name].valueSentWei),
      directInWei: per[name].directInWei.toString(),
      startWei: per[name].startWei,
      endWei: per[name].endWei,
      deltaWei: per[name].deltaWei,
      impliedOtherInWei: per[name].impliedOtherInWei,
      hashes: per[name].hashes,
    };
  }

  return {
    method: "on-chain gasUsed * effectiveGasPrice plus value sent, reconciled to balance deltas",
    fromBlock: input.fromBlock,
    toBlock: input.toBlock,
    txCount: txs.length,
    wallets: walletsOut,
    internalTransfers,
    externalInflows,
    excluded,
    excludedFeeWei: excludedFeeWei.toString(),
    totalGasWei: totalGasWei.toString(),
    totalGasOkb: formatOkb(totalGasWei),
    valueLeftGroupWei: valueLeftGroupWei.toString(),
    treasuryGainWei: treasuryGainWei.toString(),
    treasuryGainOkb: formatOkb(treasuryGainWei),
    startTotalWei: startTotal.toString(),
    endTotalWei: endTotal.toString(),
    externalInWei: externalInWei.toString(),
    netSpentWei: netSpentWei.toString(),
    netSpentOkb: formatOkb(netSpentWei),
    budgetWei: budgetWei.toString(),
    budgetOkb: formatOkb(budgetWei),
    underBudget,
    reconciled,
    reconcileErrors,
    result,
  };
}

export async function rpcCall(rpc, method, params) {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status} for ${method}`);
  const body = await res.json();
  if (body.error) throw new Error(`RPC ${method}: ${body.error.message || JSON.stringify(body.error)}`);
  return body.result;
}

async function rpcBatch(rpc, calls) {
  const payload = calls.map((c, i) => ({ jsonrpc: "2.0", id: i, method: c.method, params: c.params }));
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status} for batch`);
  const body = await res.json();
  if (!Array.isArray(body)) throw new Error(`RPC batch failed: ${JSON.stringify(body.error || body)}`);
  const byId = new Map(body.map((row) => [row.id, row]));
  return calls.map((_, i) => {
    const row = byId.get(i);
    if (!row || row.error) throw new Error(`RPC batch item ${i}: ${row?.error?.message || "missing"}`);
    return row.result;
  });
}

/**
 * Scan a closed block window with read-only RPC calls and return a fixture-shaped object.
 */
export async function collectWindow({ rpc, fromBlock, toBlock, wallets, batchSize = 8 }) {
  const names = Object.keys(wallets);
  const watched = new Map(names.map((n) => [lower(wallets[n]), n]));
  const startBlock = fromBlock - 1;
  const balances = { start: {}, end: {} };
  const nonces = { start: {}, end: {} };
  for (const name of names) {
    const addr = wallets[name];
    balances.start[name] = BigInt(await rpcCall(rpc, "eth_getBalance", [addr, "0x" + startBlock.toString(16)])).toString();
    balances.end[name] = BigInt(await rpcCall(rpc, "eth_getBalance", [addr, "0x" + toBlock.toString(16)])).toString();
    nonces.start[name] = Number(await rpcCall(rpc, "eth_getTransactionCount", [addr, "0x" + startBlock.toString(16)]));
    nonces.end[name] = Number(await rpcCall(rpc, "eth_getTransactionCount", [addr, "0x" + toBlock.toString(16)]));
  }

  const hits = [];
  for (let n = fromBlock; n <= toBlock; n += batchSize) {
    const chunk = [];
    for (let b = n; b < n + batchSize && b <= toBlock; b++) chunk.push(b);
    const blocks = await rpcBatch(rpc, chunk.map((b) => ({ method: "eth_getBlockByNumber", params: ["0x" + b.toString(16), true] })));
    for (let i = 0; i < blocks.length; i++) {
      const blk = blocks[i];
      if (!blk) continue;
      for (const tx of blk.transactions || []) {
        const from = lower(tx.from);
        const to = tx.to ? lower(tx.to) : "";
        if (watched.has(from) || watched.has(to)) {
          hits.push({
            hash: tx.hash,
            block: chunk[i],
            from,
            to: to || null,
            nonce: Number(tx.nonce),
            valueWei: BigInt(tx.value).toString(),
            selector: (tx.input || "0x").slice(0, 10),
          });
        }
      }
    }
  }

  const transactions = [];
  for (let i = 0; i < hits.length; i += batchSize) {
    const chunk = hits.slice(i, i + batchSize);
    const receipts = await rpcBatch(rpc, chunk.map((h) => ({ method: "eth_getTransactionReceipt", params: [h.hash] })));
    for (let j = 0; j < chunk.length; j++) {
      const rc = receipts[j];
      transactions.push({
        ...chunk[j],
        gasUsed: BigInt(rc.gasUsed).toString(),
        effectiveGasPrice: BigInt(rc.effectiveGasPrice).toString(),
        status: rc.status,
      });
    }
  }
  transactions.sort((a, b) => a.block - b.block || (a.nonce ?? 0) - (b.nonce ?? 0));
  return { fromBlock, toBlock, wallets, balances, nonces, transactions };
}
