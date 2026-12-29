import type { Hash, PublicClient, TransactionReceipt } from "viem";

/**
 * Waits for a transaction receipt and throws when the transaction was mined but reverted.
 * viem's waitForTransactionReceipt resolves for reverted transactions too, so callers that
 * skip this check would report a failed transaction as confirmed.
 */
export async function waitForSuccessfulReceipt(
  client: PublicClient,
  hash: Hash,
  label = "Transaction",
): Promise<TransactionReceipt> {
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new Error(`${label} failed on X Layer (transaction reverted).`);
  }
  return receipt;
}
