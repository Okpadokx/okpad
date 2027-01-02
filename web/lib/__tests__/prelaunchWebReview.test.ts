/** Pre-launch website review: each check either shows a gap or proves the defense holds. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import { buildCsp } from "../csp.ts";
import { defaultPublicTradeToken, visibleExploreTokens } from "../config.ts";
import { isImpersonationToken } from "../impersonation.ts";
import { setupFromSearch } from "../launchSetup.ts";
import { parseMetadata, resolveImageUrl, sanitizeUrl } from "../metadata.ts";
import { isBlockedHostname, isBlockedIp, normalizeFetchableImageUrl } from "../imageHash.ts";
import { isSameSiteRequest } from "../requestGuard.ts";
import { MAX_APPROVAL } from "../txGuard.ts";
import { findWalletCalls } from "./helpers/walletCalls.ts";

const ROOT = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");

const OKP = {
  address: "0xa8bF4f24A2462EEa648c24f2Dd6c371585Bb0000",
  name: "OkPad",
  symbol: "OKP",
  metadataURI: '{"twitter":"https://x.com/okpadfamily","website":"https://okpad.family"}',
};
const FAMILY = {
  address: "0x2ed1E024D5c2C4046D67Cf3cFe5e88dC3D528879",
  name: "OKPad Family",
  symbol: "OKP",
  metadataURI: '{"twitter":"https://x.com/okpadfamily","website":"https://okpad.family"}',
};
const REAL = {
  address: "0xd435e90B35F2fBc04bf3b075830Ed6A2530C4a03",
  name: "Ok cat",
  symbol: "Okcat",
  metadataURI: "",
};

test("wallet sends stay behind the transaction guard", () => {
  const files: string[] = [];
  const walk = (dir: URL) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".next" || name === "test" || name === "__tests__" || name === "scripts" || name === "public" || name.startsWith(".")) continue;
      const next = new URL(name + "/", dir);
      try {
        if (statSync(next).isDirectory()) {
          walk(next);
          continue;
        }
      } catch {
        /* file */
      }
      const file = new URL(name, dir);
      if (/\.(tsx?|mjs)$/.test(name) && !name.endsWith(".d.ts")) files.push(file.pathname);
    }
  };
  walk(ROOT);
  const problems = files.flatMap((file) => findWalletCalls(readFileSync(file, "utf8"), file).problems);
  assert.deepEqual(problems, []);
});

test("approvals cannot be unlimited", () => {
  assert.equal(MAX_APPROVAL, 1n << 128n);
  assert.ok(MAX_APPROVAL < 2n ** 256n - 1n);
  const trade = read("lib/trade.ts");
  assert.match(trade, /approve\(amount,/);
  assert.doesNotMatch(trade, /maxUint256/);
});

test("token names, comments and image links cannot inject markup", () => {
  assert.equal(parseMetadata('{"description":"<script>alert(1)</script>","image":"javascript:alert(1)"}').description, "");
  assert.equal(parseMetadata('{"image":"javascript:alert(1)"}').image, "");
  assert.equal(parseMetadata('{"image":"data:text/html,hi"}').image, "");
  assert.equal(resolveImageUrl("javascript:alert(1)"), "");
  assert.throws(() => sanitizeUrl("https://okpad.family/<script>"));
  const comments = read("components/TokenComments.tsx");
  assert.match(comments, /\{item\.body\}/);
  assert.doesNotMatch(comments, /dangerouslySetInnerHTML/);
  const tokenView = read("components/TokenView.tsx");
  assert.match(tokenView, /\{meta\.description\}/);
  assert.doesNotMatch(tokenView, /dangerouslySetInnerHTML/);
  const layout = read("app/layout.tsx");
  const inline = layout.slice(layout.indexOf("__html:"), layout.indexOf("__html:") + 700);
  assert.match(inline, /__okpadLaunchSnapshot=fetch\("\/api\/snapshot/);
  assert.doesNotMatch(inline, /\$\{/);
});

test("page policy blocks framing and unexpected script", () => {
  const csp = buildCsp({ nonce: "review-nonce" });
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /script-src-attr 'none'/);
  assert.match(csp, /'nonce-review-nonce'/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  const headers = read("next.config.ts");
  assert.match(headers, /X-Frame-Options/);
  assert.match(headers, /DENY/);
});

test("image hash fetch refuses private and metadata addresses", () => {
  assert.equal(normalizeFetchableImageUrl("https://127.0.0.1/x.png"), null);
  assert.equal(normalizeFetchableImageUrl("https://169.254.169.254/latest"), null);
  assert.equal(normalizeFetchableImageUrl("http://example.com/a.png"), null);
  assert.equal(isBlockedIp("169.254.169.254"), true);
  assert.equal(isBlockedHostname("metadata.google.internal"), true);
  const route = read("app/api/image-hash/route.ts");
  assert.match(route, /fetchImageContentHash/);
});

test("launch links cannot set a fee wallet or a contract", () => {
  assert.equal(setupFromSearch("?setup=community"), "community");
  assert.equal(setupFromSearch("?setup=community&feeRecipient=0x1111111111111111111111111111111111111111"), "community");
  const setup = read("lib/launchSetup.ts");
  assert.match(setup, /never sets the name, ticker, picture, links, first/);
  assert.doesNotMatch(setup, /writeContract|sendTransaction/);
});

test("fake OKPad coins stay off trade lists and cannot be the default trade", () => {
  assert.equal(isImpersonationToken(OKP), true);
  assert.equal(isImpersonationToken(FAMILY), true);
  assert.equal(isImpersonationToken(REAL), false);
  assert.deepEqual(
    visibleExploreTokens([OKP, FAMILY, REAL]).map((row) => row.address),
    [REAL.address],
  );
  assert.equal(defaultPublicTradeToken([OKP, FAMILY, REAL], OKP.address)?.address, REAL.address);
  assert.equal(defaultPublicTradeToken([OKP, FAMILY], OKP.address), null);
});

test("an address ending in 0c0c is not treated as the official token", () => {
  const vanity = {
    address: "0x1111111111111111111111111111111111110c0c",
    name: "OKPad",
    symbol: "OKPAD",
    metadataURI: "",
  };
  assert.equal(isImpersonationToken(vanity), true);
  const impersonation = read("lib/impersonation.ts");
  assert.doesNotMatch(impersonation, /0c0c/i);
});

test("cross-site posts are refused and public env names are not secrets", () => {
  assert.equal(isSameSiteRequest(new Headers({ host: "okpad.family", origin: "https://evil.example" })), false);
  assert.equal(isSameSiteRequest(new Headers({ host: "okpad.family", "sec-fetch-site": "cross-site" })), false);
  const config = read("lib/config.ts");
  assert.doesNotMatch(config, /NEXT_PUBLIC_.*(SECRET|PRIVATE_KEY|READ_WRITE_TOKEN)/);
  const clientFiles = ["lib/config.ts", "lib/csp.ts", "lib/chains.ts", "components/LaunchApp.tsx"];
  for (const file of clientFiles) {
    assert.doesNotMatch(read(file), /OKPAD_KEEPER_PRIVATE_KEY|BLOB_READ_WRITE_TOKEN|TOKEN_IMAGE_READ_WRITE_TOKEN/);
  }
});

test("snapshot, metrics and sparklines currently have no per-visitor limit", () => {
  // Documents the availability gap. A later fix should add a limiter and invert this check.
  for (const file of ["app/api/snapshot/route.ts", "app/api/metrics/route.ts", "app/api/sparklines/route.ts"]) {
    assert.doesNotMatch(read(file), /SlidingWindowIpRateLimiter|SharedRateLimiter/);
  }
  assert.match(read("app/api/search/route.ts"), /SlidingWindowIpRateLimiter/);
  assert.match(read("app/api/rpc/route.ts"), /SlidingWindowIpRateLimiter/);
});

test("RPC fallback drops impersonation rows before page state", () => {
  const app = read("components/LaunchApp.tsx");
  assert.match(app, /fallbackState\.tokens\.filter\(\(t\) => !isHiddenFromPublicLists\(t\)\)/);
  assert.doesNotMatch(app, /fallbackState\.tokens\.filter\(\(t\) => !isHiddenExploreToken\(t\.address\)\)/);
  assert.match(app, /visibleExploreTokens\(tokens\)/);
});

test("moderation owner on main is the current owner", () => {
  const moderation = read("lib/moderation.ts");
  assert.match(moderation, /0x448311052223c8B090e9f5d0D5E33881f3AE97af/);
  assert.doesNotMatch(moderation, /0xf9CA8656f11e9F867363fD42A737C6837244bA1A/);
});

test("keeper refuses the deployer and owner keys and defaults to dry-run", () => {
  const tx = readFileSync(new URL("../../../keeper/src/tx.ts", import.meta.url), "utf8");
  const config = readFileSync(new URL("../../../keeper/src/config.ts", import.meta.url), "utf8");
  assert.match(tx, /DEPLOYER_ADDRESS/);
  assert.match(tx, /OWNER_ADDRESS/);
  assert.match(tx, /dedicated low-balance keeper key/);
  assert.match(config, /dryRun: !execute/);
  assert.match(config, /OKPAD_KEEPER_PRIVATE_KEY/);
  assert.doesNotMatch(config, /XLAYER_DEPLOYER_PRIVATE_KEY/);
});
