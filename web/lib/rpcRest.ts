const REST_MS = 30_000;

/**
 * OKPad's own RPC answers "too many requests" or "busy" when it needs a break. The next source then answers, and
 * ours is left alone for a while, so a page does not keep asking a server that already said no.
 */
export function restWhenBusy(now: () => number = Date.now) {
  let restUntil = 0;
  return {
    onFetchRequest: () => {
      if (now() < restUntil) throw new Error("OKPad's RPC is taking a break");
    },
    onFetchResponse: (response: Response) => {
      if (response.status === 429 || response.status === 503) restUntil = now() + REST_MS;
    },
  };
}
