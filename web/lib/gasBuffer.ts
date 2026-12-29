import type { Abi, Account, Address, PublicClient } from "viem";

/** Extra gas added on top of eth_estimateGas for fee collect and claim transactions (30%). */
export const FEE_GAS_BUFFER_BPS = 3000n;

export function withGasBuffer(estimate: bigint, bufferBps: bigint = FEE_GAS_BUFFER_BPS): bigint {
  return (estimate * (10_000n + bufferBps) + 9_999n) / 10_000n;
}

/**
 * Estimates gas for a contract write and adds a buffer.
 *
 * Wallets and nodes can submit a fee collect or claim with a gas limit at or slightly under the
 * estimate. Those calls end in a nonReentrant function, and the reentrancy lock reset needs gas
 * left at the end, so a limit a few hundred gas short makes the whole transaction fail out of gas.
 * Unused gas is refunded, so the buffer costs nothing unless it is needed.
 *
 * Returns undefined when the estimate fails, so the wallet falls back to its own gas limit.
 */
export async function bufferedContractGas(
  client: PublicClient,
  request: {
    account: Account | Address;
    address: Address;
    abi: Abi | readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
    value?: bigint;
  },
): Promise<bigint | undefined> {
  try {
    const estimate = await client.estimateContractGas(request as never);
    return withGasBuffer(estimate);
  } catch {
    return undefined;
  }
}
