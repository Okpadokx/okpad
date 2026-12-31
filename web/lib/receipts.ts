import type { Address, Hash, Hex, PublicClient, TransactionReceipt } from "viem";
import { REPLACED_CODE } from "./formErrors.ts";
import { readFreshFromNow } from "./rpcRest.ts";

/** What the wallet was asked to send, so a speed-up can still be matched after the first hash disappears. */
export type SentTransaction = {
  from: Address;
  nonce: number;
  /** Block observed before the wallet was opened. */
  fromBlock?: bigint;
  to: Address;
  data: Hex;
  value: bigint;
};

const WAIT_MS = 180_000;
const MAX_BLOCKS_PER_POLL = 16n;

function sameAddress(a: string | null | undefined, b: string | null | undefined) {
  return (a || "").toLowerCase() === (b || "").toLowerCase();
}

function replacementReason(
  original: { to: string | null; value: bigint; input: string },
  next: { from: string; to: string | null; value: bigint; input: string },
): "repriced" | "cancelled" | "replaced" {
  if (sameAddress(next.to, original.to) && next.value === original.value && next.input.toLowerCase() === original.input.toLowerCase()) {
    return "repriced";
  }
  if (sameAddress(next.from, next.to) && next.value === 0n) return "cancelled";
  return "replaced";
}

async function receiptOrNull(client: PublicClient, hash: Hash) {
  try {
    return await client.getTransactionReceipt({ hash });
  } catch {
    return null;
  }
}

/**
 * Some nodes, including the local fork, drop the first hash once the wallet replaces it.
 * viem only notices a replacement when that first hash can still be read, so look up the
 * sender and nonce ourselves and take the transaction that actually mined.
 */
async function waitWhenHashDisappears(
  client: PublicClient,
  hash: Hash,
  sent: SentTransaction | undefined,
  timeoutMs: number,
): Promise<{ receipt: TransactionReceipt; replaced: boolean }> {
  const started = Date.now();
  let known: { from: Address; nonce: number; to: Address | null; value: bigint; input: string } | null = sent
    ? { from: sent.from, nonce: sent.nonce, to: sent.to, value: sent.value, input: sent.data }
    : null;
  // A replacement may already be mined before the first hash disappears.
  let nextBlock = sent?.fromBlock;
  while (Date.now() - started < timeoutMs) {
    const direct = await receiptOrNull(client, hash);
    if (direct) return { receipt: direct, replaced: false };

    if (!known) {
      try {
        const tx = await client.getTransaction({ hash });
        known = { from: tx.from, nonce: tx.nonce, to: tx.to, value: tx.value, input: tx.input };
      } catch {
        /* the node may already have dropped the replaced hash */
      }
    }

    if (known) {
      try {
        const latest = await client.getBlockNumber();
        nextBlock ??= latest;
        // Scan each block once, with a per-poll limit to bound RPC traffic after a long wallet prompt.
        const lastBlock = nextBlock + MAX_BLOCKS_PER_POLL - 1n < latest
          ? nextBlock + MAX_BLOCKS_PER_POLL - 1n
          : latest;
        while (nextBlock <= lastBlock) {
          const block = await client.getBlock({ blockNumber: nextBlock, includeTransactions: true });
          const match = block.transactions.find((tx) =>
            typeof tx !== "string" && sameAddress(tx.from, known!.from) && tx.nonce === known!.nonce && tx.hash.toLowerCase() !== hash.toLowerCase(),
          );
          if (match && typeof match !== "string") {
            const receipt = await receiptOrNull(client, match.hash);
            // Keep this block for the next poll if the node has not indexed the receipt yet.
            if (!receipt) break;
            const reason = replacementReason(known, match);
            return { receipt, replaced: reason !== "repriced" };
          }
          nextBlock += 1n;
        }
      } catch {
        // A temporarily unavailable node should not turn a pending transaction into a failed one.
      }
    }

    await new Promise((resolve) => setTimeout(resolve, client.pollingInterval || 1_000));
  }
  throw new Error(`Timed out waiting for ${hash}.`);
}

/**
 * Waits for a transaction receipt and throws when the transaction was mined but reverted.
 * viem's waitForTransactionReceipt resolves for reverted transactions too, so callers that
 * skip this check would report a failed transaction as confirmed. The same goes for a transaction
 * that was cancelled or swapped for another one in the wallet: viem then returns that other one's
 * receipt. Speeding up sends the same call again, so that still counts.
 */
export async function waitForSuccessfulReceipt(
  client: PublicClient,
  hash: Hash,
  label = "Transaction",
  sent?: SentTransaction,
): Promise<TransactionReceipt> {
  let replaced = false;
  let receipt: TransactionReceipt;
  if (typeof client.getTransactionReceipt === "function" && typeof client.getBlock === "function") {
    const found = await waitWhenHashDisappears(client, hash, sent, WAIT_MS);
    receipt = found.receipt;
    replaced = found.replaced;
  } else {
    receipt = await client.waitForTransactionReceipt({ hash, onReplaced: ({ reason }) => (replaced = reason !== "repriced") });
  }
  readFreshFromNow();
  if (replaced) throw new Error(`${label} was cancelled or replaced in the wallet (${REPLACED_CODE}).`);
  if (receipt.status !== "success") {
    throw new Error(`${label} failed on X Layer (transaction reverted).`);
  }
  return receipt;
}
