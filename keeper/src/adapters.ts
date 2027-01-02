import { AutoDividendAdapter } from "./autoAdapter.js";
/**
 * Pluggable distributor adapters.
 *
 * The keeper core (enumeration, fee collection, holder discovery, allocation,
 * gas budgeting, retries, dry-run) is independent of how dividends are paid.
 * An adapter supplies the contract-specific calls:
 *   - harvestCalls: move collected fees into the distributor (after LpLocker collection)
 *   - rewardAssets / availableRewards: what the distributor can pay out now
 *   - planPayouts: turn holders + available rewards into payout transactions
 *   - excludedHolders: extra addresses that must not receive payouts
 *
 * Built-in adapters:
 *   harvest-only  Collect LP fees only; no payouts. Safe default until the
 *                 automatic-dividend contract interface is final.
 *   generic-push  Config-driven push adapter: reads the payable balance held by
 *                 the distributor and calls a configured batch function such as
 *                 distribute(address[],uint256[]) or distribute(address,address[],uint256[]).
 *                 Configured through KEEPER_ADAPTER_CONFIG (JSON).
 */
import { readFileSync } from "node:fs";
import { getAddress, parseAbi, type Abi, type Address, type Hex } from "viem";
import { encodeCall, readContract } from "./chain.js";
import { erc20Abi, feeRouterAbi } from "./abis.js";
import type { KeeperConfig } from "./config.js";
import type { DividendToken } from "./enumerate.js";
import type { Holder } from "./holders.js";
import { allocate, chunk, type Payout } from "./allocate.js";
import type { RpcClient } from "./rpc.js";
import { WOKB } from "./config.js";

export const NATIVE = "native" as const;
export type RewardAsset = typeof NATIVE | Address;

export interface PlannedCall {
  kind: "collect" | "harvest" | "payout" | "reclaim";
  label: string;
  to: Address;
  data: Hex;
  token: Address;
  asset?: RewardAsset;
  payouts?: Payout[];
  /** Revert reasons that mean "nothing to do", not a failure. */
  benignReverts?: string[];
  /** Optional minimum gas limit floor (e.g. MIN_COLLECT_GAS guard on syncRewards). */
  minGasLimit?: bigint;
}

export interface AdapterContext {
  rpc: RpcClient;
  config: KeeperConfig;
  block: bigint;
  log?: (m: string) => void;
}

export interface PayoutPlan {
  calls: PlannedCall[];
  notes: string[];
}

export interface DividendAdapter {
  readonly name: string;
  /** True when the adapter sends payouts to holders. */
  readonly paysHolders: boolean;
  harvestCalls(ctx: AdapterContext, t: DividendToken): Promise<PlannedCall[]>;
  rewardAssets(ctx: AdapterContext, t: DividendToken): Promise<RewardAsset[]>;
  availableRewards(ctx: AdapterContext, t: DividendToken, asset: RewardAsset): Promise<bigint>;
  planPayouts(ctx: AdapterContext, t: DividendToken, asset: RewardAsset, holders: Holder[], available: bigint): Promise<PayoutPlan>;
  excludedHolders(t: DividendToken): Address[];
  minPayout(asset: RewardAsset): bigint;
  /** Optional custom enumeration (defaults to enumerateDividendTokens). */
  listDividendTokens?(ctx: AdapterContext): Promise<DividendToken[]>;
  /** "current" = positive balances only; "ever-held" = every address that ever held the token. */
  readonly candidateMode?: "current" | "ever-held";
  /** Optional permissionless maintenance calls (e.g. excluding secondary V3 pools). */
  /** True when the adapter decides itself whether and when to collect LP fees. */
  readonly managesCollection?: boolean;
  /** Collection + round-close calls chosen by the adapter. */
  roundCalls?(ctx: AdapterContext, t: DividendToken): Promise<{ calls: PlannedCall[]; note: string }>;
  /** Optional reclaim of expired (>90d) failed payouts back to the reward pot. */
  planReclaims?(ctx: AdapterContext, t: DividendToken, failedUsers: Address[]): Promise<{ calls: PlannedCall[]; notes: string[]; clearedUsers: Address[] }>;
}

export function assetKey(asset: RewardAsset): string {
  return asset === NATIVE ? NATIVE : asset.toLowerCase();
}

export function isNativeQuote(quote: Address): boolean {
  return quote.toLowerCase() === WOKB.toLowerCase() || quote === "0x0000000000000000000000000000000000000000";
}

/** Reward assets implied by the launch quote: native OKB for WOKB launches, otherwise the ERC-20 quote. */
export function defaultRewardAssets(t: DividendToken): RewardAsset[] {
  return isNativeQuote(t.quote) ? [NATIVE] : [t.quote];
}

abstract class BaseAdapter implements DividendAdapter {
  abstract readonly name: string;
  abstract readonly paysHolders: boolean;
  constructor(protected readonly config: KeeperConfig) {}

  async harvestCalls(_ctx?: AdapterContext, _t?: DividendToken): Promise<PlannedCall[]> {
    return [];
  }

  async rewardAssets(_ctx: AdapterContext, t: DividendToken): Promise<RewardAsset[]> {
    return defaultRewardAssets(t);
  }

  async availableRewards(_ctx?: AdapterContext, _t?: DividendToken, _asset?: RewardAsset): Promise<bigint> {
    return 0n;
  }

  async planPayouts(
    _ctx?: AdapterContext,
    _t?: DividendToken,
    _asset?: RewardAsset,
    _holders?: Holder[],
    _available?: bigint,
  ): Promise<PayoutPlan> {
    return { calls: [], notes: ["adapter does not pay holders"] };
  }

  excludedHolders(t: DividendToken): Address[] {
    return [t.distributor];
  }

  minPayout(asset: RewardAsset): bigint {
    return this.config.minPayout[assetKey(asset)] ?? this.config.defaultMinPayout;
  }
}

export class HarvestOnlyAdapter extends BaseAdapter {
  readonly name = "harvest-only";
  readonly paysHolders = false;
}

export interface GenericPushConfig {
  /**
   * Human-readable ABI signature of the batch payout function.
   * Native:  "distribute(address[] recipients, uint256[] amounts)"
   * ERC-20:  "distributeToken(address asset, address[] recipients, uint256[] amounts)"
   */
  nativePayoutSignature?: string;
  tokenPayoutSignature?: string;
  /** Optional harvest calls on the distributor, e.g. "syncRewards()". */
  nativeHarvestSignature?: string;
  tokenHarvestSignature?: string;
  /** Where undistributed rewards sit: "distributor" (balance) or "feeRouter" (creatorFees credit). */
  balanceSource?: "distributor" | "feeRouter";
  /** Extra reward assets to check besides the launch quote. */
  extraAssets?: Address[];
  excludedHolders?: Address[];
  /** Minimum payouts per asset, overriding env. */
  minPayout?: Record<string, string>;
}

function fnName(sig: string): string {
  const m = /^\s*(?:function\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(sig);
  if (!m) throw new Error(`Invalid function signature: ${sig}`);
  return m[1]!;
}

function abiOf(sig: string): Abi {
  const s = sig.trim().startsWith("function") ? sig.trim() : `function ${sig.trim()}`;
  return parseAbi([s]) as Abi;
}

export class GenericPushAdapter extends BaseAdapter {
  readonly name = "generic-push";
  readonly paysHolders = true;
  constructor(
    config: KeeperConfig,
    readonly options: GenericPushConfig,
  ) {
    super(config);
  }

  async harvestCalls(_ctx: AdapterContext, t: DividendToken): Promise<PlannedCall[]> {
    const calls: PlannedCall[] = [];
    for (const asset of await this.rewardAssets(_ctx, t)) {
      const sig = asset === NATIVE ? this.options.nativeHarvestSignature : this.options.tokenHarvestSignature;
      if (!sig) continue;
      const abi = abiOf(sig);
      const name = fnName(sig);
      const inputs = ((abi[0] as unknown) as { inputs: unknown[] }).inputs.length;
      calls.push({
        kind: "harvest",
        label: `${name} ${asset}`,
        to: t.distributor,
        data: encodeCall(abi, name, inputs === 1 ? [asset] : []),
        token: t.token,
        asset,
        benignReverts: ["NothingToClaim", "NothingToSync"],
      });
    }
    return calls;
  }

  async rewardAssets(_ctx: AdapterContext, t: DividendToken): Promise<RewardAsset[]> {
    const assets = defaultRewardAssets(t);
    for (const a of this.options.extraAssets ?? []) {
      const n = getAddress(a);
      if (n === "0x0000000000000000000000000000000000000000") {
        if (!assets.includes(NATIVE)) assets.push(NATIVE);
        continue;
      }
      if (!assets.some((x) => x !== NATIVE && x.toLowerCase() === n.toLowerCase()) && !(assets.includes(NATIVE) && n.toLowerCase() === WOKB.toLowerCase())) {
        assets.push(n);
      }
    }
    return assets;
  }

  async availableRewards(ctx: AdapterContext, t: DividendToken, asset: RewardAsset): Promise<bigint> {
    const source = this.options.balanceSource ?? "distributor";
    if (source === "feeRouter") {
      if (asset === NATIVE) {
        return readContract<bigint>(ctx.rpc, ctx.config.addresses.feeRouter, feeRouterAbi, "creatorFees", [t.distributor], ctx.block);
      }
      return readContract<bigint>(ctx.rpc, ctx.config.addresses.feeRouter, feeRouterAbi, "creatorFeesQuote", [t.distributor, asset], ctx.block);
    }
    if (asset === NATIVE) return ctx.rpc.getBalance(t.distributor, ctx.block);
    return readContract<bigint>(ctx.rpc, asset, erc20Abi, "balanceOf", [t.distributor], ctx.block);
  }

  async planPayouts(_ctx: AdapterContext, t: DividendToken, asset: RewardAsset, holders: Holder[], available: bigint): Promise<PayoutPlan> {
    const sig = asset === NATIVE ? this.options.nativePayoutSignature : this.options.tokenPayoutSignature;
    if (!sig) return { calls: [], notes: [`no payout signature configured for ${asset}`] };
    const alloc = allocate(holders, available, this.minPayout(asset));
    const notes = [
      `${asset}: available=${available} eligible=${alloc.eligibleHolders} paying=${alloc.payouts.length} skippedBelowMin=${alloc.skippedBelowMin} paid=${alloc.paid} carry=${alloc.carry}`,
    ];
    const abi = abiOf(sig);
    const name = fnName(sig);
    const calls = chunk(alloc.payouts, this.config.batchSize).map((batch, i) => ({
      kind: "payout" as const,
      label: `${name} ${asset} batch ${i + 1} (${batch.length} holders)`,
      to: t.distributor,
      data: encodeCall(
        abi,
        name,
        asset === NATIVE
          ? [batch.map((p) => p.address), batch.map((p) => p.amount)]
          : [asset, batch.map((p) => p.address), batch.map((p) => p.amount)],
      ),
      token: t.token,
      asset,
      payouts: batch,
    }));
    return { calls, notes };
  }

  excludedHolders(t: DividendToken): Address[] {
    return [t.distributor, ...(this.options.excludedHolders ?? []).map((a) => getAddress(a))];
  }

  minPayout(asset: RewardAsset): bigint {
    const o = this.options.minPayout?.[assetKey(asset)];
    return o !== undefined ? BigInt(o) : super.minPayout(asset);
  }
}

const registry = new Map<string, (config: KeeperConfig) => DividendAdapter>();

export function registerAdapter(name: string, factory: (config: KeeperConfig) => DividendAdapter): void {
  registry.set(name, factory);
}

registerAdapter("harvest-only", (c) => new HarvestOnlyAdapter(c));
registerAdapter("auto-dividend", (c) => new AutoDividendAdapter(c));
registerAdapter("generic-push", (c) => {
  if (!c.adapterConfigPath) throw new Error("generic-push adapter requires KEEPER_ADAPTER_CONFIG (JSON file)");
  const options = JSON.parse(readFileSync(c.adapterConfigPath, "utf8")) as GenericPushConfig;
  return new GenericPushAdapter(c, options);
});

export function loadAdapter(config: KeeperConfig): DividendAdapter {
  const factory = registry.get(config.adapter);
  if (!factory) throw new Error(`Unknown adapter "${config.adapter}". Known: ${[...registry.keys()].join(", ")}`);
  return factory(config);
}
