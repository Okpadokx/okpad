/** Reads what a trade really paid out from its receipt, so the page never repeats an estimate as a fact. */
type Log = { address: string; topics: readonly string[]; data: string };

/** Transfer(address,address,uint256) */
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** Withdrawal(address,uint256), emitted by WOKB when it is turned back into OKB. */
export const WITHDRAWAL_TOPIC = "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65";
/** TaxedSell(address,address,uint256,uint256,uint256) */
export const TAXED_SELL_TOPIC = "0xae23522159addf5cb68a740937ca36e52ff4d36f431a800e4cc3da94c6e101e2";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const topicAddress = (topic?: string) => "0x" + (topic ?? "").slice(-40);

function netTransfer(logs: readonly Log[], asset: string, account: string): bigint {
  let net = 0n;
  for (const log of logs) {
    if (!same(log.address, asset) || log.topics[0] !== TRANSFER_TOPIC || log.topics.length !== 3) continue;
    const amount = BigInt(log.data);
    if (same(topicAddress(log.topics[2]), account)) net += amount;
    if (same(topicAddress(log.topics[1]), account)) net -= amount;
  }
  return net;
}

export function readTradeResult(
  logs: readonly Log[],
  opts: { side: "buy" | "sell"; account: string; token: string; quote: string; wokb: string; native: boolean; taxRouter?: string },
): { tokens: bigint | null; paidOut: bigint | null } {
  const moved = netTransfer(logs, opts.token, opts.account);
  const tokens = opts.side === "buy" ? moved : -moved;
  let paidOut: bigint | null = null;
  if (opts.side === "sell") {
    const taxed = logs.find((log) => opts.taxRouter && same(log.address, opts.taxRouter) && log.topics[0] === TAXED_SELL_TOPIC);
    if (taxed) paidOut = BigInt("0x" + taxed.data.slice(2 + 128, 2 + 192));
    else if (opts.native) {
      paidOut = logs
        .filter((log) => same(log.address, opts.wokb) && log.topics[0] === WITHDRAWAL_TOPIC)
        .reduce((sum, log) => sum + BigInt(log.data), 0n);
    } else paidOut = netTransfer(logs, opts.quote, opts.account);
  }
  return { tokens: tokens > 0n ? tokens : null, paidOut: paidOut !== null && paidOut > 0n ? paidOut : null };
}
