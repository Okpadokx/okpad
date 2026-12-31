import { NextResponse, type NextRequest } from "next/server";
import { buildCsp } from "@/lib/csp";
import { CHINESE_SITE_ENABLED } from "@/lib/features";
import {
  LOCALE_COOKIE,
  LOCALE_HEADER,
  PATH_HEADER,
  ZH_PREFIX,
  localeFromPathname,
  stripLocalePrefix,
} from "@/lib/i18n/locale";

const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** A page opened by the browser itself, not a background fetch, a file or a link checker. */
function isPageVisit(request: NextRequest): boolean {
  if (request.method !== "GET") return false;
  const dest = request.headers.get("sec-fetch-dest");
  if (dest && dest !== "document") return false;
  if (request.headers.get("rsc") === "1") return false;
  if (/bot|crawl|spider|slurp|preview/i.test(request.headers.get("user-agent") ?? "")) return false;
  return true;
}

/** Gives every page its own script nonce. Next.js reads it from the request header and adds it to its scripts. */
export function middleware(request: NextRequest) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const csp = buildCsp({
    nonce,
    dev: process.env.NODE_ENV !== "production",
    rpcUrls: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL, process.env.NEXT_PUBLIC_MAINNET_RPC_URL],
  });
  const pathname = request.nextUrl.pathname;
  const locale = localeFromPathname(pathname);
  const saved = request.cookies.get(LOCALE_COOKIE)?.value;

  if (!CHINESE_SITE_ENABLED && locale === "zh-CN") {
    const url = request.nextUrl.clone();
    url.pathname = stripLocalePrefix(pathname);
    const redirect = NextResponse.redirect(url, 307);
    redirect.headers.set("Content-Security-Policy", csp);
    redirect.headers.set("Cache-Control", "no-store");
    return redirect;
  }

  // A visitor who chose Chinese and opens an English address goes to the same page in Chinese.
  // Only the saved choice counts: never the IP address, never Accept-Language.
  if (CHINESE_SITE_ENABLED && locale === "en" && saved === "zh-CN" && isPageVisit(request)) {
    const url = request.nextUrl.clone();
    url.pathname = pathname === "/" ? ZH_PREFIX : ZH_PREFIX + pathname;
    const redirect = NextResponse.redirect(url, 307);
    redirect.headers.set("Content-Security-Policy", csp);
    redirect.headers.set("Cache-Control", "no-store");
    redirect.headers.set("Vary", "Cookie");
    return redirect;
  }

  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  headers.set(LOCALE_HEADER, locale);
  headers.set(PATH_HEADER, pathname);

  let response: NextResponse;
  if (locale === "zh-CN") {
    // /zh/docs is served by the same page as /docs, rendered in Chinese.
    const url = request.nextUrl.clone();
    url.pathname = stripLocalePrefix(pathname);
    response = NextResponse.rewrite(url, { request: { headers } });
  } else {
    response = NextResponse.next({ request: { headers } });
  }
  response.headers.set("Content-Security-Policy", csp);
  if (locale === "zh-CN" && saved !== "zh-CN") {
    response.cookies.set(LOCALE_COOKIE, "zh-CN", { path: "/", maxAge: COOKIE_MAX_AGE, sameSite: "lax" });
  }
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only. next.config.ts covers the API, images and built files, which never hold a page.
      source: "/((?!api/|_next/static|_next/image|i/|(?:site-version|favicon\\.ico|icon\\.svg|apple-icon\\.png|og\\.jpg|okpad-logo\\.svg|robots\\.txt|llms\\.txt|sitemap\\.xml)$).*)",
      // Only Next's own background fetches send this header, and those are never shown as a page.
      missing: [{ type: "header", key: "next-router-prefetch" }],
    },
  ],
};
