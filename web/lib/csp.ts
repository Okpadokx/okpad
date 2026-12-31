/**
 * Content security policy for pages. Set per request by middleware.ts, because every page's inline
 * scripts carry a fresh nonce. Anything without that nonce, or from an address not listed here, does
 * not run.
 */
const PRIVY = "https://auth.privy.io";
const TURNSTILE = "https://challenges.cloudflare.com";

function origin(url: string | undefined): string | null {
  try {
    return url ? new URL(url.trim()).origin : null;
  } catch {
    return null;
  }
}

export function buildCsp({ nonce, dev = false, rpcUrls = [] }: { nonce: string; dev?: boolean; rpcUrls?: (string | undefined)[] }): string {
  const connect = new Set([
    "'self'",
    // X Layer's public nodes. lib/txGuard.ts reads the chain here, past OKPad's own server.
    "https://rpc.xlayer.tech",
    "https://xlayerrpc.okx.com",
    ...rpcUrls.map(origin).filter((value): value is string => value !== null),
    // Sign-in and the wallet that comes with an email or X account.
    PRIVY,
    "https://*.rpc.privy.systems",
    // WalletConnect and Coinbase Wallet.
    "https://explorer-api.walletconnect.com",
    "https://explorer-api.walletconnect.org",
    "wss://relay.walletconnect.com",
    "wss://relay.walletconnect.org",
    "wss://www.walletlink.org",
    // Token image client uploads go straight to Vercel Blob.
    "https://vercel.com",
    "https://*.blob.vercel-storage.com",
    "https://*.public.blob.vercel-storage.com",
    ...(dev ? ["ws:", "http://127.0.0.1:8546", "http://localhost:8546"] : []),
  ]);
  return [
    "default-src 'self'",
    // 'self' covers the site's own files. Turnstile is Privy's bot check on sign-in. Development needs eval.
    `script-src 'self' 'nonce-${nonce}' ${TURNSTILE}${dev ? " 'unsafe-eval'" : ""}`,
    "script-src-attr 'none'",
    // Privy's sign-in window and React's style attributes write styles at run time, so this one stays open.
    "style-src 'self' 'unsafe-inline'",
    // Token pictures can live on any https host. ipfs:// links are loaded through https://ipfs.io.
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    "media-src 'none'",
    `connect-src ${[...connect].join(" ")}`,
    `frame-src ${PRIVY} https://verify.walletconnect.com https://verify.walletconnect.org ${TURNSTILE}`,
    // OKPad has no service worker or background worker, so none may start.
    "worker-src 'none'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}
