const REST_MS = 30_000;

/** True for a request for a whole block with all its transactions. */
function wantsFullBlock(body: unknown): boolean {
  if (typeof body !== "string" || !body.includes("eth_getBlockBy")) return false;
  try {
    const parsed = JSON.parse(body) as { params?: unknown[] } | { params?: unknown[] }[];
    return [parsed].flat().some((one) => one.params?.[1] === true);
  } catch {
    return false;
  }
}

/**
 * When a page leaves OKPad's own RPC out, so the next source answers without a failed request first:
 * - for a while after it said "too many requests" or "busy";
 * - for whole blocks, which it never serves. viem asks for one while it waits for a transaction, to see
 *   whether the wallet replaced it with a faster one.
 */
export function ownRpcRules(now: () => number = Date.now) {
  let restUntil = 0;
  return {
    onFetchRequest: (_request: Request, init: RequestInit) => {
      if (now() < restUntil) throw new Error("OKPad's RPC is taking a break");
      if (wantsFullBlock(init.body)) throw new Error("OKPad's RPC does not serve whole blocks");
    },
    onFetchResponse: (response: Response) => {
      if (response.status === 429 || response.status === 503) restUntil = now() + REST_MS;
    },
  };
}
