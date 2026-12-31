import type { ChainKey } from "./chains";
import type { FeeRouterState, TokenRow } from "./rpc";
import { feeFromJson, quoteUsdPricesFromJson, tokenFromJson, type LaunchSnapshot, type SnapshotToken, type TokenSnapshot } from "./snapshotCodec";

export type ClientSnapshot = {
  deployed: boolean;
  launchFee: bigint;
  blockNumber: bigint | null;
  chainId: number | null;
  feeRouter: FeeRouterState | null;
  tokens: TokenRow[];
  quoteUsdPrices: Record<string, number>;
  /** Public tokens in total when `tokens` holds only some of them. */
  tokenCount: number | null;
  /** True when one set of OKPad contracts could not be read, so tokens can be missing or out of date. */
  incomplete: boolean;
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
    tokenCount: payload.tokenCount ?? null,
    incomplete: Boolean(payload.incompleteSuites?.length),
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

type SearchAnswer = { tokens?: SnapshotToken[]; total?: number };

async function readSearch(query: string): Promise<SearchAnswer> {
  const response = await fetch("/api/search?" + query, { signal: AbortSignal.timeout(6_000) });
  if (!response.ok) throw new Error("Search failed");
  return (await response.json()) as SearchAnswer;
}

export type SearchHit = Pick<SnapshotToken, "address" | "name" | "symbol" | "metadataURI">;

/** Search over every launch. The list on the page holds only part of them when there are very many. */
export async function searchAllTokens(query: string): Promise<SearchHit[]> {
  return (await readSearch(new URLSearchParams({ q: query }).toString())).tokens ?? [];
}

/** The same search with whole rows, for lists that show prices, and how many tokens match in all. */
export async function searchTokenList(query: string): Promise<{ rows: TokenRow[]; total: number }> {
  const answer = await readSearch(new URLSearchParams({ q: query, rows: "1" }).toString());
  const rows = (answer.tokens ?? []).map(tokenFromJson);
  return { rows, total: answer.total ?? rows.length };
}

/** The token list plus everything this wallet launched or earns from, which a shortened list can leave out. */
export async function fetchWalletSnapshot(chainKey: ChainKey, wallet: string): Promise<ClientSnapshot> {
  const snapshot = await fetchLaunchSnapshot(chainKey);
  if (snapshot.tokenCount === null || chainKey !== "mainnet") return snapshot;
  // The public list stays usable when the optional wallet search fails.
  const own = (await readSearch(new URLSearchParams({ wallet }).toString()).catch(() => null))?.tokens ?? [];
  const listed = new Set(snapshot.tokens.map((t) => t.address.toLowerCase()));
  return { ...snapshot, tokens: [...snapshot.tokens, ...own.filter((t) => !listed.has(t.address.toLowerCase())).map(tokenFromJson)] };
}
