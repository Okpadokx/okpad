import type { NextConfig } from "next";

/** For everything that is not a page. Pages get their own policy, with a nonce, from middleware.ts. */
const NOT_A_PAGE_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
/** Next.js workers load sibling chunks with importScripts, so static scripts may load from this origin. */
const STATIC_SCRIPT_CSP = "default-src 'none'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// Only names every current browser knows. An unknown one prints an error in the console of every page.
const PERMISSIONS = [
  "accelerometer", "autoplay", "camera", "display-capture", "geolocation", "gyroscope",
  "magnetometer", "microphone", "midi", "payment", "serial",
].map((name) => name + "=()").join(", ");

const STATIC_ASSET_CACHE = "public, max-age=86400, stale-while-revalidate=604800";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  compress: true,
  poweredByHeader: false,
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/zh", destination: "/" },
        { source: "/zh/:path*", destination: "/:path*" },
      ],
    };
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: PERMISSIONS },
          // Wallets open windows of their own, which plain "same-origin" would cut off from the page.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
          { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
        ],
      },
      ...["/api/:path*", "/_next/image", "/site-version"].map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: NOT_A_PAGE_CSP }],
      })),
      {
        source: "/_next/static/:path*",
        headers: [{ key: "Content-Security-Policy", value: STATIC_SCRIPT_CSP }],
      },
      // Uploaded pictures: opened on their own, they may not run or load anything.
      { source: "/i/:path*", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; sandbox" }] },
      { source: "/token-images/:path*", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; sandbox" }] },
      {
        source: "/(okpad-logo\.svg|og\.jpg|favicon\.ico)",
        headers: [{ key: "Cache-Control", value: STATIC_ASSET_CACHE }],
      },
    ];
  },
};

export default nextConfig;
