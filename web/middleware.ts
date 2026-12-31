import { NextResponse, type NextRequest } from "next/server";
import { buildCsp } from "@/lib/csp";

/** Gives every page its own script nonce. Next.js reads it from the request header and adds it to its scripts. */
export function middleware(request: NextRequest) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const csp = buildCsp({
    nonce,
    dev: process.env.NODE_ENV !== "production",
    rpcUrls: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL, process.env.NEXT_PUBLIC_MAINNET_RPC_URL],
  });
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only. next.config.ts covers the API, images and built files, which never hold a page.
      source: "/((?!api/|_next/static|_next/image|i/|token-images/|(?:site-version|favicon\\.ico|icon\\.svg|apple-icon\\.png|og\\.jpg|okpad-logo\\.svg|robots\\.txt|llms\\.txt|sitemap\\.xml)$).*)",
      // Only Next's own background fetches send this header, and those are never shown as a page.
      missing: [{ type: "header", key: "next-router-prefetch" }],
    },
  ],
};
