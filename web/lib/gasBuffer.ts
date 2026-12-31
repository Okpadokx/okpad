import type { Abi, Account, Address, PublicClient } from "viem";

/** Extra gas added on top of eth_estimateGas for fee collect and claim transactions (30%). */
export const FEE_GAS_BUFFER_BPS = 3000n;

export function withGasBuffer(estimate: bigint, bufferBps: bigint = FEE_GAS_BUFFER_BPS): bigint {
  if (estimate < 0n || bufferBps < 0n) throw new RangeError("Gas estimates and buffers must be non-negative.");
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

/**
 * Highest gas limit the website asks for on a launch. One transaction can use at most 16,777,216
 * gas (2^24, the EIP-7825 limit), so the 30% buffer is trimmed to stay just under that.
 */
export const LAUNCH_GAS_CAP = 16_700_000n;

export const LAUNCH_GAS_TOO_HIGH_MESSAGE =
  "This launch needs more gas than X Layer allows in one transaction, so it would fail. Nothing was sent. Try it without a first buy, or try again later.";

/** Buffered launch gas, capped at LAUNCH_GAS_CAP and never below the raw estimate. Throws when the estimate is over the cap. */
export function launchGasLimit(estimate: bigint): bigint {
  if (estimate > LAUNCH_GAS_CAP) throw new Error(LAUNCH_GAS_TOO_HIGH_MESSAGE);
  const buffered = withGasBuffer(estimate);
  return buffered > LAUNCH_GAS_CAP ? LAUNCH_GAS_CAP : buffered;
}

/** True when a node refused to estimate because the call needs more than its per-transaction gas allowance. */
function isOverGasAllowance(err: unknown): boolean {
  let cursor: unknown = err;
  for (let depth = 0; depth < 6 && cursor && typeof cursor === "object"; depth++) {
    const row = cursor as { message?: unknown; details?: unknown; cause?: unknown };
    for (const text of [row.message, row.details]) {
      if (typeof text !== "string") continue;
      // A small allowance means the wallet can't pay for the gas, which is a different problem.
      const match = text.match(/gas required exceeds allowance \((\d+)\)/i);
      if (match && BigInt(match[1]!) >= LAUNCH_GAS_CAP) return true;
    }
    cursor = row.cause;
  }
  return false;
}

/**
 * Gas limit for the launch transaction. Returns undefined when the estimate fails for an unrelated
 * reason, so the wallet falls back to its own limit, and throws when the launch can't fit.
 */
export async function launchContractGas(
  client: PublicClient,
  request: Parameters<typeof bufferedContractGas>[1],
): Promise<bigint | undefined> {
  let estimate: bigint;
  try {
    estimate = await client.estimateContractGas(request as never);
  } catch (err) {
    if (isOverGasAllowance(err)) throw new Error(LAUNCH_GAS_TOO_HIGH_MESSAGE);
    return undefined;
  }
  return launchGasLimit(estimate);
}
