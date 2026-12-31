/** Claim: nothing on the site can open a wallet to send or sign except lib/txGuard.ts. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import { findWalletCalls } from "./helpers/walletCalls.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const SKIP = new Set(["node_modules", ".next", "__tests__", "test", "public", "scripts"]);

function sources(dir = ROOT): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = dir + name;
    if (statSync(path).isDirectory()) return SKIP.has(name) || name.startsWith(".") ? [] : sources(path + "/");
    return /\.(tsx?|jsx?|mjs|cjs)$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

test("no file on the site reaches a wallet around the guard", () => {
  const files = sources();
  assert.ok(files.length > 100 && files.some((file) => file.endsWith("/middleware.ts")), "the scan must see the whole site");
  const found = files.map((file) => findWalletCalls(readFileSync(file, "utf8"), file));
  assert.deepEqual(found.flatMap((row) => row.problems), []);
  // 1 Burn Map tile, 1 war chests (five kinds), 3 launch, 2 trade, 2 creator fees, 2 dividends, 3 referrals. A new one needs its own rule in checkCall and a test.
  assert.equal(found.reduce((sum, row) => sum + row.guarded, 0), 14);
});

test("inside the guard the wallet is opened in exactly two places", () => {
  const guard = readFileSync(ROOT + "lib/txGuard.ts", "utf8");
  assert.equal(guard.match(/walletClient\.writeContract\(/g)?.length, 1);
  assert.equal(guard.match(/walletClient\.signMessage\(/g)?.length, 1);
  assert.doesNotMatch(guard, /sendTransaction|signTypedData|eth_send|personal_sign|sendCalls/);
});

const BYPASSES: Record<string, string> = {
  "direct write": "wallet.walletClient.writeContract({ address });",
  "optional write": "walletClient?.writeContract?.({ address });",
  "write taken out of the client": "const { writeContract } = walletClient; writeContract({});",
  "write under another name": "const { writeContract: go } = walletClient; go({});",
  "write as a value": "const go = walletClient.writeContract; go({});",
  "write by string": 'walletClient["writeContract"]({});',
  "write by computed name": "walletClient[name]({});",
  "write after a guarded call": 'import { guarded } from "@/lib/txGuard"; guarded({ walletClient, account }, intent); walletClient.writeContract({});',
  "guard with checks switched off": 'import { guarded } from "@/lib/txGuard"; guarded({ walletClient, account, client: fake }, intent).writeContract({});',
  "guard with pins switched off": 'import { guarded } from "@/lib/txGuard"; guarded({ walletClient, account, pins: {} }, intent).writeContract({});',
  "guard with unknown options": 'import { guarded } from "@/lib/txGuard"; guarded(options, intent).writeContract({});',
  "guard with spread options": 'import { guarded } from "@/lib/txGuard"; guarded({ ...options }, intent).writeContract({});',
  "fake guard": "const guarded = () => walletClient; guarded({ walletClient }, intent).writeContract({});",
  "imported fake guard": 'import { guarded } from "./other"; guarded({ walletClient }, intent).writeContract({});',
  "send": "walletClient.sendTransaction({});",
  "raw send": "client.sendRawTransaction({});",
  "batch": "walletClient.sendCalls({});",
  "typed data": "walletClient.signTypedData({});",
  "message": "wallet.signMessage({ message });",
  "delegation": "walletClient.signAuthorization({});",
  "Privy send hook": 'import { useSendTransaction } from "@privy-io/react-auth";',
  "Privy typed data hook": 'import { useSignTypedData } from "@privy-io/react-auth";',
  "viem actions": 'import { writeContract as w } from "viem/actions";',
  "late viem actions": 'const m = await import("viem/actions");',
  "raw request": 'provider.request({ method: "eth_sendTransaction", params });',
  "raw request, hidden method": "provider.request({ method, params });",
  "request by string": 'provider["request"]({ method });',
  "request taken out": "const { request } = provider;",
  "request renamed": "const { request: ask } = provider;",
  "injected wallet": "window.ethereum;",
  "injected wallet by name": "window[key];",
  "unlimited approval": 'import { maxUint256 } from "viem";',
};

test("the scan catches every known way around", () => {
  for (const [name, code] of Object.entries(BYPASSES)) assert.ok(findWalletCalls(code, "components/New.tsx").problems.length > 0, name);
  // lib/wallet.ts may also read the pending nonce, without sending or signing.
  assert.deepEqual(findWalletCalls('provider.request({ method: "eth_chainId" });', "lib/wallet.ts").problems, []);
  assert.deepEqual(findWalletCalls('client.request({ method: "eth_getTransactionCount", params: [account, "pending"] });', "lib/wallet.ts").problems, []);
  assert.ok(findWalletCalls('client.request({ method: "eth_getTransactionCount" });', "lib/trade.ts").problems.length > 0);
  for (const code of ['provider.request({ method: "eth_sendTransaction" });', "provider.request({ method });", "provider.request(args);"]) {
    assert.ok(findWalletCalls(code, "lib/wallet.ts").problems.length > 0, code);
  }
});

test("the scan leaves honest code alone", () => {
  const honest = [
    'import { guarded } from "@/lib/txGuard"; await guarded({ walletClient, account, onConfirm }, { kind: "claim-dividends" }).writeContract({ address });',
    "// walletClient.sendTransaction would be a bypass",
    "export function GET(request: Request) { return request.url; }",
    "signOkpadMessage(walletClient, account, message);",
  ];
  for (const code of honest) assert.deepEqual(findWalletCalls(code, "components/Ok.tsx").problems, []);
});
