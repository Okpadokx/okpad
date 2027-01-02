/**
 * Transaction execution with dry-run, simulation, retries and receipt tracking.
 *
 * - Dry-run (default): every call is simulated with eth_call + eth_estimateGas
 *   from the keeper address (or a configured sender) and never signed.
 * - Live: signs locally with the dedicated keeper key, broadcasts, waits for the
 *   receipt. Retries are bounded. A transaction that was broadcast but not yet
 *   mined is never re-sent with a new nonce; the same raw tx is rebroadcast
 *   (idempotent) and its receipt is polled. A reverted tx is retried only if
 *   simulation still succeeds and attempts remain.
 */
import { keccak256, type Address, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { decodeErrorResult } from "viem";
import { feeRouterAbi } from "./abis.js";
import { RpcError, type RpcClient, type RpcReceipt } from "./rpc.js";
import { DEPLOYER_ADDRESS, OWNER_ADDRESS } from "./config.js";

export interface TxRequest {
  to: Address;
  data: Hex;
  label: string;
  minGasLimit?: bigint;
}

export interface TxOutcome {
  label: string;
  to: Address;
  status: "simulated" | "confirmed" | "reverted" | "skipped" | "failed" | "pending";
  gasEstimate?: bigint;
  gasUsed?: bigint;
  hash?: Hex;
  reason?: string;
}

export interface ExecutorOptions {
  rpc: RpcClient;
  chainId: number;
  dryRun: boolean;
  account?: PrivateKeyAccount;
  /** Sender used for simulation in dry-run when no key is configured. */
  simulationSender?: Address;
  gasLimitBufferBps: bigint;
  txTimeoutMs: number;
  maxAttempts: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (m: string) => void;
  /** Called with the signed hash and raw bytes before broadcast so a crash can rebroadcast the same payment. */
  onPrepared?: (info: { hash: Hex; nonce: bigint; label: string; raw: Hex }) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function loadKeeperAccount(
  privateKey: Hex | undefined,
  accountFromKey: (key: Hex) => PrivateKeyAccount = privateKeyToAccount,
): PrivateKeyAccount | undefined {
  if (!privateKey) return undefined;
  const account = accountFromKey(privateKey);
  const key = account.address.toLowerCase();
  if (key === DEPLOYER_ADDRESS.toLowerCase() || key === OWNER_ADDRESS.toLowerCase()) {
    throw new Error("OKPAD_KEEPER_PRIVATE_KEY belongs to the deployer or owner address; use a dedicated low-balance keeper key");
  }
  return account;
}

function decodeKnownErrorName(data: string): string | undefined {
  if (!/^0x[0-9a-fA-F]{8,}$/.test(data)) return undefined;
  try {
    return decodeErrorResult({ abi: feeRouterAbi, data: data as Hex }).errorName;
  } catch {
    return undefined;
  }
}

export function revertReason(error: unknown): string {
  if (error instanceof RpcError) {
    const data = typeof error.data === "string" ? error.data : "";
    const decoded = data ? decodeKnownErrorName(data) : undefined;
    return `${error.message}${decoded ? ` (${decoded})` : ""}${data ? ` data=${data}` : ""}`;
  }
  return error instanceof Error ? error.message : String(error);
}

export function isBenign(reason: string, benign: string[] = []): boolean {
  const r = reason.toLowerCase();
  return benign.some((b) => r.includes(b.toLowerCase()));
}

export class TxExecutor {
  private nonce: bigint | null = null;

  setOnPrepared(cb: ExecutorOptions["onPrepared"]): void {
    this.o.onPrepared = cb;
  }
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (m: string) => void;

  constructor(private readonly o: ExecutorOptions) {
    this.sleep = o.sleep ?? defaultSleep;
    this.log = o.log ?? (() => {});
  }

  get sender(): Address | undefined {
    return this.o.account?.address ?? this.o.simulationSender;
  }

  /** Simulate a call. Returns gas estimate or throws with the revert reason. */
  async simulate(tx: TxRequest): Promise<bigint> {
    const from = this.sender;
    const call = { to: tx.to, data: tx.data, ...(from ? { from } : {}) };
    await this.o.rpc.call(call);
    return this.o.rpc.estimateGas(call);
  }

  async execute(tx: TxRequest, benignReverts: string[] = []): Promise<TxOutcome> {
    let gasEstimate: bigint;
    try {
      gasEstimate = await this.simulate(tx);
    } catch (error) {
      const reason = revertReason(error);
      if (isBenign(reason, benignReverts)) return { label: tx.label, to: tx.to, status: "skipped", reason };
      return { label: tx.label, to: tx.to, status: "failed", reason: `simulation failed: ${reason}` };
    }
    if (this.o.dryRun) return { label: tx.label, to: tx.to, status: "simulated", gasEstimate };
    if (!this.o.account) throw new Error("Live execution requires OKPAD_KEEPER_PRIVATE_KEY");

    let last: TxOutcome | undefined;
    for (let attempt = 1; attempt <= this.o.maxAttempts; attempt++) {
      const outcome = await this.sendOnce(tx, gasEstimate);
      if (outcome.status === "confirmed") return outcome;
      if (outcome.status === "pending") return outcome; // never double-send
      last = outcome;
      if (outcome.status === "reverted") {
        try {
          await this.simulate(tx);
        } catch (error) {
          const reason = revertReason(error);
          return { ...outcome, status: isBenign(reason, benignReverts) ? "skipped" : "reverted", reason };
        }
      }
      this.log(`${tx.label}: attempt ${attempt} ${outcome.status} (${outcome.reason ?? ""}); retrying`);
      await this.sleep(Math.min(1000 * 2 ** (attempt - 1), 8000));
      if (outcome.status === "reverted") {
        // Nonce was consumed by the reverted tx.
        this.nonce = null;
      }
    }
    return last ?? { label: tx.label, to: tx.to, status: "failed", reason: "no attempt made" };
  }

  private async nextNonce(account: PrivateKeyAccount): Promise<bigint> {
    if (this.nonce === null) {
      this.nonce = await this.o.rpc.getTransactionCount(account.address, "pending");
    }
    return this.nonce;
  }

  private async sendOnce(tx: TxRequest, gasEstimate: bigint): Promise<TxOutcome> {
    const account = this.o.account!;
    const nonce = await this.nextNonce(account);
    const gasPrice = await this.o.rpc.getGasPrice();
    const buffered = (gasEstimate * this.o.gasLimitBufferBps + 9_999n) / 10_000n;
    const gas = tx.minGasLimit && tx.minGasLimit > buffered ? tx.minGasLimit : buffered;
    const raw = await account.signTransaction({
      chainId: this.o.chainId,
      type: "legacy",
      to: tx.to,
      data: tx.data,
      nonce: Number(nonce),
      gas,
      gasPrice,
      value: 0n,
    });
    const hash = keccak256(raw);
    this.o.onPrepared?.({ hash, nonce, label: tx.label, raw });
    try {
      await this.o.rpc.sendRawTransaction(raw);
    } catch (error) {
      const reason = revertReason(error);
      if (/already known|known transaction|already imported|nonce too low/i.test(reason)) {
        this.log(`${tx.label}: broadcast reported "${reason}"; tracking ${hash}`);
      } else if (/insufficient funds/i.test(reason)) {
        return { label: tx.label, to: tx.to, status: "failed", reason, hash };
      } else if (error instanceof RpcError && /revert|invalid/i.test(reason)) {
        return { label: tx.label, to: tx.to, status: "failed", reason, hash };
      } else {
        // Broadcast outcome unknown: check whether the tx landed before retrying.
        const receipt = await this.o.rpc.getTransactionReceipt(hash).catch(() => null);
        if (!receipt) return { label: tx.label, to: tx.to, status: "failed", reason: `broadcast failed: ${reason}`, hash };
      }
    }
    const receipt = await this.waitForReceipt(hash, raw);
    if (!receipt) {
      // It can still land later, so the next run asks the chain for the nonce again.
      this.nonce = null;
      return { label: tx.label, to: tx.to, status: "pending", hash, gasEstimate, reason: "receipt timeout" };
    }
    this.nonce = nonce + 1n;
    const gasUsed = BigInt(receipt.gasUsed);
    if (BigInt(receipt.status) === 1n) return { label: tx.label, to: tx.to, status: "confirmed", hash, gasEstimate, gasUsed };
    return { label: tx.label, to: tx.to, status: "reverted", hash, gasEstimate, gasUsed, reason: "transaction reverted on-chain" };
  }

  private async waitForReceipt(hash: Hex, raw: Hex): Promise<RpcReceipt | null> {
    const deadline = Date.now() + this.o.txTimeoutMs;
    let polls = 0;
    while (Date.now() < deadline) {
      const receipt = await this.o.rpc.getTransactionReceipt(hash).catch(() => null);
      if (receipt) return receipt;
      polls++;
      if (polls % 5 === 0) {
        // Rebroadcast the identical signed tx in case it was dropped; same hash, same nonce.
        await this.o.rpc.sendRawTransaction(raw).catch(() => undefined);
      }
      await this.sleep(2000);
    }
    return null;
  }
}
