/** Small request checks shared by the API routes. */

export type LimitedBody = { ok: true; bytes: Uint8Array } | { ok: false; status: 400 | 413 };

/**
 * Reads a request body and stops as soon as it passes `maxBytes`, so a body sent without a
 * Content-Length header is never collected in full.
 */
export async function readLimitedBody(request: Pick<Request, "headers" | "body">, maxBytes: number): Promise<LimitedBody> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, status: 413 };
  if (!request.body) return { ok: true, bytes: new Uint8Array() };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

/** Same as readLimitedBody, decoded as UTF-8 text. */
export async function readLimitedText(
  request: Pick<Request, "headers" | "body">,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: 400 | 413 }> {
  const body = await readLimitedBody(request, maxBytes);
  return body.ok ? { ok: true, text: new TextDecoder().decode(body.bytes) } : body;
}

/**
 * False when a browser says the request comes from another website. Browsers always say so on POST.
 * Tools without a browser can leave the headers out, so rate limits still apply to everyone.
 */
export function isSameSiteRequest(headers: Pick<Headers, "get">): boolean {
  if (headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === headers.get("host");
  } catch {
    return false;
  }
}
