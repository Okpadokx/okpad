/** The page policy must allow Privy wallet login and stay closed otherwise. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildCsp } from "../csp.ts";

const prod = buildCsp({ nonce: "test-nonce" });
const directives = Object.fromEntries(
  prod.split("; ").map((part) => {
    const [name, ...rest] = part.split(" ");
    return [name, rest.join(" ")];
  }),
);

test("production CSP lets Privy run its sign-in worker and frames", () => {
  assert.equal(directives["worker-src"], "'self'");
  assert.equal(directives["child-src"], "https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org");
  assert.match(directives["frame-src"]!, /https:\/\/auth\.privy\.io/);
  assert.match(directives["frame-src"]!, /https:\/\/verify\.walletconnect\.com/);
  assert.match(directives["frame-src"]!, /https:\/\/verify\.walletconnect\.org/);
  assert.match(directives["frame-src"]!, /https:\/\/challenges\.cloudflare\.com/);
  assert.match(directives["connect-src"]!, /https:\/\/auth\.privy\.io/);
  assert.match(directives["connect-src"]!, /https:\/\/\*\.rpc\.privy\.systems/);
  assert.match(directives["script-src"]!, /'nonce-test-nonce'/);
  assert.doesNotMatch(prod, /worker-src 'none'/);
  assert.doesNotMatch(directives["script-src"]!, /unsafe-eval/);
  assert.equal(directives["object-src"], "'none'");
  assert.equal(directives["frame-ancestors"], "'none'");
});

test("the page policy source no longer blocks every worker", () => {
  const src = readFileSync(new URL("../csp.ts", import.meta.url), "utf8");
  assert.match(src, /worker-src 'self'/);
  assert.match(src, /child-src/);
  assert.doesNotMatch(src, /worker-src 'none'/);
});

test("the merged page policy keeps the 0C0C worker and Privy frames together", () => {
  assert.equal(directives["worker-src"], "'self'", "the 0C0C miner and Privy worker need workers from this origin");
  assert.equal(directives["child-src"], "https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org");
  assert.match(directives["frame-src"]!, /https:\/\/auth\.privy\.io/);
  const next = readFileSync(new URL("../../next.config.ts", import.meta.url), "utf8");
  assert.match(next, /STATIC_SCRIPT_CSP/, "worker chunks under /_next/static must be allowed to load");
  assert.match(next, /\/_next\/static\/:path\*/);
});

test("CSP connect-src keeps only http and https RPC origins", () => {
  const csp = buildCsp({
    nonce: "test-nonce",
    rpcUrls: [
      "https://rpc.example",
      "http://127.0.0.1:8545",
      "javascript:alert(1)",
      "file:///tmp/x",
      "ws://localhost:8546",
      "wss://example.com",
    ],
  });
  const connect = csp.split("; ").find((part) => part.startsWith("connect-src ")) ?? "";
  assert.match(connect, /https:\/\/rpc\.example/);
  assert.match(connect, /http:\/\/127\.0\.0\.1:8545/);
  assert.doesNotMatch(connect, /(^| )null( |$)/);
  assert.doesNotMatch(connect, /javascript:/);
  assert.doesNotMatch(connect, /file:/);
  assert.doesNotMatch(connect, /ws:\/\/localhost:8546/);
  assert.doesNotMatch(connect, /wss:\/\/example\.com/);
});
