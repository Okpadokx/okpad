const REST_MS = 30_000;
/**
 * Less than half of what /api/rpc allows one address per minute, whatever two minutes meet in its count. Someone
 * trading fast then moves on to the public nodes by themselves instead of running into a refused request.
 */
const OWN_REQUESTS_PER_MINUTE = 190;
/** A little longer than /api/rpc keeps an answer, so nothing read before a transaction is shown after it. */
const FRESH_MS = 6_000;
let freshUntil = 0;

/** Call when a transaction from this page is confirmed. Reads skip the server's short cache for a moment. */
export function readFreshFromNow(now = Date.now()) {
  freshUntil = now + FRESH_MS;
}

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
 * - after it asked a lot within one minute;
 * - for a while after it said "too many requests" or "busy";
 * - for whole blocks, which it never serves. viem asks for one while it waits for a transaction, to see
 *   whether the wallet replaced it with a faster one.
 */
export function ownRpcRules(now: () => number = Date.now) {
  let restUntil = 0;
  let minute = { from: 0, count: 0 };
  return {
    onFetchRequest: (request: Request, init: RequestInit) => {
      if (now() < restUntil) throw new Error("OKPad's RPC is taking a break");
      if (wantsFullBlock(init.body)) throw new Error("OKPad's RPC does not serve whole blocks");
      if (now() - minute.from >= 60_000) minute = { from: now(), count: 0 };
      if (minute.count >= OWN_REQUESTS_PER_MINUTE) throw new Error("OKPad's RPC has answered enough for this minute");
      minute.count += 1;
      if (now() < freshUntil) return { ...init, url: request.url + "&fresh=1" };
    },
    onFetchResponse: (response: Response) => {
      if (response.status === 429 || response.status === 503) restUntil = now() + REST_MS;
    },
  };
}
