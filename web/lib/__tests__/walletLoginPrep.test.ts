/** Wallet login must put an injected wallet on X Layer before Privy asks it to sign. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);

type Call = { method: string; params?: unknown[] };

function fakeProvider(startChain: string) {
  const calls: Call[] = [];
  let chain = startChain;
  let accounts: string[] = [];
  const provider = {
    calls,
    request: async ({ method, params }: Call) => {
      calls.push({ method, params });
      if (method === "eth_accounts") return accounts;
      if (method === "eth_requestAccounts") {
        accounts = ["0x1111111111111111111111111111111111111111"];
        return accounts;
      }
      if (method === "eth_chainId") return chain;
      if (method === "wallet_switchEthereumChain") {
        const next = (params?.[0] as { chainId?: string } | undefined)?.chainId;
        if (next === "0xc4" && chain !== "0xc4" && startChain === "0x1") {
          const err = new Error('Unrecognized chain ID "0xc4".') as Error & { code: number };
          err.code = 4902;
          throw err;
        }
        if (next) chain = next;
        return null;
      }
      if (method === "wallet_addEthereumChain") {
        chain = "0xc4";
        return null;
      }
      throw new Error("unexpected " + method);
    },
  };
  return provider;
}

test("login prep connects a wallet on another network and adds X Layer before Privy signs", async () => {
  const provider = fakeProvider("0x1");
  (globalThis as Record<string, unknown>).window = { ethereum: provider };
  const { prepareInjectedLogin } = await import("../wallet.ts");
  await prepareInjectedLogin("mainnet");
  assert.deepEqual(
    provider.calls.map((call) => call.method),
    ["eth_accounts", "eth_requestAccounts", "eth_chainId", "wallet_switchEthereumChain", "wallet_addEthereumChain", "eth_chainId", "eth_chainId", "eth_chainId"],
  );
  const added = provider.calls.find((call) => call.method === "wallet_addEthereumChain")?.params?.[0] as {
    chainId?: string;
    chainName?: string;
    rpcUrls?: string[];
    nativeCurrency?: { symbol?: string };
    blockExplorerUrls?: string[];
  };
  assert.equal(added?.chainId, "0xc4");
  assert.equal(added?.chainName, "X Layer");
  assert.deepEqual(added?.rpcUrls, ["https://rpc.xlayer.tech"]);
  assert.equal(added?.nativeCurrency?.symbol, "OKB");
  assert.deepEqual(added?.blockExplorerUrls, ["https://www.oklink.com/xlayer"]);
});

test("login prep leaves a wallet that is already on X Layer alone", async () => {
  const provider = fakeProvider("0xc4");
  provider.request = async ({ method, params }: Call) => {
    provider.calls.push({ method, params });
    if (method === "eth_accounts") return ["0x1111111111111111111111111111111111111111"];
    if (method === "eth_chainId") return "0xc4";
    throw new Error("unexpected " + method);
  };
  (globalThis as Record<string, unknown>).window = { ethereum: provider };
  const { prepareInjectedLogin } = await import("../wallet.ts?ready" as string);
  await prepareInjectedLogin("mainnet");
  assert.deepEqual(
    provider.calls.map((call) => call.method),
    ["eth_accounts", "eth_chainId"],
  );
});

test("the sign-in window opens without waiting for an injected wallet", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../components/WalletSessionHost.tsx", import.meta.url), "utf8");
  assert.match(src, /setLoginWanted\(true\)/);
  assert.match(src, /watchSelectedInjectedWallet\(/);
  assert.doesNotMatch(src, /prepareInjectedLogin\("mainnet"\)\.finally\(\(\) => setLoginWanted\(true\)\)/);
  const open = src.slice(src.indexOf("const openLogin"), src.indexOf("const onLoginOpened"));
  assert.ok(open.indexOf("setLoginWanted(true)") < open.indexOf("watchSelectedInjectedWallet"));
});
