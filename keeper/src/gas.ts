/**
 * Gas budgeting for keeper runs.
 *
 * Each planned transaction gets a gas limit = estimate * buffer. A run stops
 * adding transactions when the run gas budget is exhausted, when the keeper's
 * OKB cannot cover the gas while keeping its reserve, or when the gas price is
 * above the configured ceiling. Transactions left over are retried next run.
 */

export interface GasPolicy {
  runGasBudget: bigint;
  maxTxGas: bigint;
  gasLimitBufferBps: bigint;
  maxGasPriceWei: bigint;
  minKeeperBalanceWei: bigint;
}

export function gasLimitFor(estimate: bigint, bufferBps: bigint): bigint {
  return (estimate * bufferBps + 9_999n) / 10_000n;
}

export class GasBudget {
  used = 0n;
  spentWei = 0n;
  constructor(
    readonly policy: GasPolicy,
    readonly gasPrice: bigint,
    readonly keeperBalance: bigint,
  ) {}

  /** Returns null when the tx fits, otherwise the reason it does not. */
  check(gasLimit: bigint): string | null {
    if (this.gasPrice > this.policy.maxGasPriceWei) return `gas price ${this.gasPrice} above ceiling ${this.policy.maxGasPriceWei}`;
    if (gasLimit > this.policy.maxTxGas) return `gas limit ${gasLimit} above per-tx max ${this.policy.maxTxGas}`;
    if (this.used + gasLimit > this.policy.runGasBudget) return "run gas budget exhausted";
    const cost = gasLimit * this.gasPrice;
    if (this.keeperBalance - this.spentWei - cost < this.policy.minKeeperBalanceWei) return "keeper balance too low for gas";
    return null;
  }

  reserve(gasLimit: bigint): void {
    this.used += gasLimit;
    this.spentWei += gasLimit * this.gasPrice;
  }

  /** Record actual usage after a receipt (replaces the reserved estimate). */
  settle(reservedGas: bigint, gasUsed: bigint, effectiveGasPrice: bigint): void {
    this.used += gasUsed - reservedGas;
    this.spentWei += gasUsed * effectiveGasPrice - reservedGas * this.gasPrice;
  }
}

/** Static cost model used for planning and reporting when no estimate is available. */
export interface CostModel {
  /** Fixed overhead per payout transaction. */
  baseGas: bigint;
  /** Marginal gas per native OKB recipient. */
  perRecipientNative: bigint;
  /** Marginal gas per ERC-20 recipient. */
  perRecipientErc20: bigint;
}

/** Gas `HolderDividendPool.batchClaimFor` can forward to one native recipient. */
export const NATIVE_PUSH_GAS = 100_000n;

export const DEFAULT_COST_MODEL: CostModel = {
  baseGas: 60_000n,
  perRecipientNative: NATIVE_PUSH_GAS,
  perRecipientErc20: 55_000n,
};

export function estimatePayoutGas(recipients: number, native: boolean, model: CostModel = DEFAULT_COST_MODEL): bigint {
  return model.baseGas + BigInt(recipients) * (native ? model.perRecipientNative : model.perRecipientErc20);
}

/**
 * Native OKB payouts must be at least the gas cost of sending that one payment.
 * The floor covers the 100,000 gas a native push can forward, plus the call overhead in the cost model.
 * ERC-20 rewards are not denominated in OKB, so the configured threshold stays in force.
 */
export function minPayoutCoveringGas(threshold: bigint, gasPrice: bigint, native: boolean, model: CostModel = DEFAULT_COST_MODEL): bigint {
  if (!native || gasPrice <= 0n) return threshold;
  const gas = model.baseGas + (model.perRecipientNative > NATIVE_PUSH_GAS ? model.perRecipientNative : NATIVE_PUSH_GAS);
  const gasCost = gas * gasPrice;
  return threshold > gasCost ? threshold : gasCost;
}

export function payoutCostWei(holders: number, batchSize: number, native: boolean, gasPrice: bigint, model: CostModel = DEFAULT_COST_MODEL): { txs: number; gas: bigint; wei: bigint } {
  if (!Number.isSafeInteger(holders) || holders < 0) throw new RangeError("Invalid holder count");
  if (!Number.isSafeInteger(batchSize) || batchSize <= 0) throw new RangeError("Invalid batch size");
  const txs = holders === 0 ? 0 : Math.ceil(holders / batchSize);
  const perRecipient = native ? model.perRecipientNative : model.perRecipientErc20;
  const gas = BigInt(txs) * model.baseGas + BigInt(holders) * perRecipient;
  return { txs, gas, wei: gas * gasPrice };
}
