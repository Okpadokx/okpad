import type { Hash, PublicClient, TransactionReceipt } from "viem";
import { REPLACED_CODE } from "./tradeChecks.ts";

/**
 * Waits for a transaction receipt and throws when the transaction was mined but reverted.
 * viem's waitForTransactionReceipt resolves for reverted transactions too, so callers that
 * skip this check would report a failed transaction as confirmed.
 *
 * It also follows a transaction the wallet replaced. When the replacement is a cancel, or a
 * different transaction (speed-up that changed the call), the original never ran, so this throws
 * TX_REPLACED even if the replacement itself succeeded. A repriced replacement is the same
 * transaction with a higher fee and still counts as done.
 */
export async function waitForSuccessfulReceipt(
  client: PublicClient,
  hash: Hash,
  label = "Transaction",
): Promise<TransactionReceipt> {
  let cancelledOrReplaced = false;
  const receipt = await client.waitForTransactionReceipt({
    hash,
    onReplaced(replacement) {
      if (replacement.reason !== "repriced") cancelledOrReplaced = true;
    },
  });
  if (cancelledOrReplaced) throw new Error(REPLACED_CODE);
  if (receipt.status !== "success") {
    throw new Error(`${label} failed on X Layer (transaction reverted).`);
  }
  return receipt;
}

