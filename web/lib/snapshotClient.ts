import type { ChainKey } from "./chains";
import type { FeeRouterState, TokenRow } from "./rpc";
import { feeFromJson, quoteUsdPricesFromJson, tokenFromJson, type LaunchSnapshot, type TokenSnapshot } from "./snapshotCodec";

export type ClientSnapshot = {
  deployed: boolean;
  launchFee: bigint;
  blockNumber: bigint | null;
  chainId: number | null;
  feeRouter: FeeRouterState | null;
  tokens: TokenRow[];
  quoteUsdPrices: Record<string, number>;
};

type PrefetchWindow = Window & {
  __okpadLaunchSnapshot?: Promise<LaunchSnapshot>;
  __okpadTokenSnapshot?: Promise<TokenSnapshot>;
};

async function readJson<T>(url: string): Promise<T> {
  if (typeof window !== "undefined") {
    const prefetch = window as PrefetchWindow;
    if (url === "/api/snapshot?chain=mainnet" && prefetch.__okpadLaunchSnapshot) {
      const pending = prefetch.__okpadLaunchSnapshot;
      prefetch.__okpadLaunchSnapshot = undefined;
      try {
        return (await pending) as T;
      } catch {
        /* fall through to a fresh request */
      }
    }
    if (url.startsWith("/api/token/") && url.endsWith("?chain=mainnet") && prefetch.__okpadTokenSnapshot) {
      const pending = prefetch.__okpadTokenSnapshot;
      prefetch.__okpadTokenSnapshot = undefined;
      try {
        return (await pending) as T;
      } catch {
        /* fall through to a fresh request */
      }
    }
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(4_500) });
  if (!response.ok) throw new Error(`Snapshot request failed (${response.status})`);
  return (await response.json()) as T;
}

export async function fetchLaunchSnapshot(chainKey: ChainKey): Promise<ClientSnapshot> {
  const payload = await readJson<LaunchSnapshot>(`/api/snapshot?chain=${chainKey}`);
  return {
    deployed: payload.deployed,
    launchFee: BigInt(payload.launchFee),
    blockNumber: payload.blockNumber ? BigInt(payload.blockNumber) : null,
    chainId: payload.chainId,
    feeRouter: feeFromJson(payload.feeRouter),
    tokens: payload.tokens.map(tokenFromJson),
    quoteUsdPrices: quoteUsdPricesFromJson(payload.quoteUsdPrices),
  };
}

export async function fetchTokenSnapshot(chainKey: ChainKey, address: string): Promise<{
  deployed: boolean;
  feeRouter: FeeRouterState | null;
  token: TokenRow | null;
  impersonation: boolean;
}> {
  const payload = await readJson<TokenSnapshot>(`/api/token/${address}?chain=${chainKey}`);
  return {
    deployed: payload.deployed,
    feeRouter: feeFromJson(payload.feeRouter),
    token: payload.token ? tokenFromJson(payload.token) : null,
    impersonation: payload.impersonation === true,
  };
}
