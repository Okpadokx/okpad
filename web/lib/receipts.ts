import type { Hash, PublicClient, TransactionReceipt } from "viem";
import { REPLACED_CODE } from "./formErrors.ts";
import { readFreshFromNow } from "./rpcRest.ts";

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
): Promise<TransactionReceipt> {
  let replaced = false;
  const receipt = await client.waitForTransactionReceipt({ hash, onReplaced: ({ reason }) => (replaced = reason !== "repriced") });
  readFreshFromNow();
  if (replaced) throw new Error(`${label} was cancelled or replaced in the wallet (${REPLACED_CODE}).`);
  if (receipt.status !== "success") {
    throw new Error(`${label} failed on X Layer (transaction reverted).`);
  }
  return receipt;
}
