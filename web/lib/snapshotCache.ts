import type { ChainKey } from "./chains";
import { readLaunchpadState, readTelemetry } from "./rpc";
import { snapshotToJson, type LaunchSnapshot, type TokenSnapshot } from "./snapshotCodec";

const FRESH_MS = 5_000;
const STALE_MS = 30_000;

type CacheEntry<T> = {
  value: T;
  freshUntil: number;
  staleUntil: number;
};

const snapshotCache = new Map<ChainKey, CacheEntry<LaunchSnapshot>>();
const snapshotInflight = new Map<ChainKey, Promise<LaunchSnapshot>>();

async function buildSnapshot(chainKey: ChainKey): Promise<LaunchSnapshot> {
  const [state, telemetry] = await Promise.all([readLaunchpadState(chainKey), readTelemetry(chainKey)]);
  return snapshotToJson({
    chainKey,
    deployed: state.deployed,
    launchFee: state.launchFee,
    blockNumber: telemetry.blockNumber,
    chainId: telemetry.chainId,
    feeRouter: state.feeRouter,
    tokens: state.tokens,
  });
}

export async function getLaunchSnapshot(chainKey: ChainKey): Promise<LaunchSnapshot> {
  const now = Date.now();
  const cached = snapshotCache.get(chainKey);
  if (cached && cached.freshUntil > now) return cached.value;

  const pending = snapshotInflight.get(chainKey);
  if (pending) {
    if (cached && cached.staleUntil > now) return cached.value;
    return pending;
  }

  const task = buildSnapshot(chainKey)
    .then((value) => {
      const stamped = Date.now();
      snapshotCache.set(chainKey, { value, freshUntil: stamped + FRESH_MS, staleUntil: stamped + STALE_MS });
      return value;
    })
    .finally(() => {
      snapshotInflight.delete(chainKey);
    });
  snapshotInflight.set(chainKey, task);

  if (cached && cached.staleUntil > now) {
    void task.catch(() => undefined);
    return cached.value;
  }
  return task;
}

export async function getTokenSnapshot(chainKey: ChainKey, address: string): Promise<TokenSnapshot> {
  const snapshot = await getLaunchSnapshot(chainKey);
  const token = snapshot.tokens.find((row) => row.address.toLowerCase() === address.toLowerCase()) ?? null;
  return {
    chainKey,
    deployed: snapshot.deployed,
    feeRouter: snapshot.feeRouter,
    token,
  };
}

export const SNAPSHOT_CACHE_CONTROL = "public, s-maxage=5, stale-while-revalidate=30";
