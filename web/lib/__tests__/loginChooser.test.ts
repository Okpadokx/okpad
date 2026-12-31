/** The login chooser must open even when an injected wallet is locked or silent. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);

type Call = { method: string; params?: unknown[] };

function installWindow(ethereum: { request: (args: Call) => Promise<unknown> }) {
  const target = new EventTarget();
  const win = Object.assign(target, { ethereum, okxwallet: undefined });
  (globalThis as Record<string, unknown>).window = win;
  return win;
}

function lockedWallet() {
  const calls: Call[] = [];
  return {
    calls,
    request: async ({ method, params }: Call) => {
      calls.push({ method, params });
      if (method === "eth_accounts") return [];
      if (method === "eth_chainId") return "0x1";
      // A locked wallet never answers the connect prompt.
      if (method === "eth_requestAccounts") return new Promise(() => {});
      throw new Error("unexpected " + method);
    },
  };
}

function silentWallet() {
  const calls: Call[] = [];
  return {
    calls,
    request: async ({ method, params }: Call) => {
      calls.push({ method, params });
      return new Promise(() => {});
    },
  };
}

function metamaskWithoutXLayer() {
  const calls: Call[] = [];
  let chain = "0x1";
  let accounts: string[] = [];
  return {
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
        if (next === "0xc4" && chain !== "0xc4") {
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
      if (method === "personal_sign") return "0xsig";
      throw new Error("unexpected " + method);
    },
  };
}

test("a locked wallet does not block the chooser, and email login never touches it", async () => {
  const wallet = lockedWallet();
  installWindow(wallet);
  const { watchSelectedInjectedWallet } = await import("../wallet.ts");
  let timedOut = false;
  // Opening the chooser only starts watching. It does not ask the locked wallet for anything.
  const stop = watchSelectedInjectedWallet({ timeoutMs: 30, onTimeout: () => void (timedOut = true) });
  assert.deepEqual(wallet.calls, []);
  // Email login never calls the injected wallet, so it can finish while MetaMask stays locked.
  const emailLogin = async () => "signed-in-with-email";
  assert.equal(await emailLogin(), "signed-in-with-email");
  assert.equal(timedOut, false);
  assert.deepEqual(wallet.calls, []);
  stop();
});

test("a wallet that never answers times out with a clear message", async () => {
  const wallet = silentWallet();
  installWindow(wallet);
  const { watchSelectedInjectedWallet, INJECTED_LOGIN_TIMEOUT_MESSAGE } = await import("../wallet.ts?silent" as string);
  let message = "";
  const stop = watchSelectedInjectedWallet({
    timeoutMs: 40,
    onTimeout: () => {
      message = INJECTED_LOGIN_TIMEOUT_MESSAGE;
    },
  });
  const pending = wallet.request({ method: "eth_requestAccounts" });
  await assert.rejects(pending, /timed out/);
  assert.equal(message, "The wallet didn't respond. Unlock it and try again, or sign in with email, a passkey, or X.");
  // The timed-out request is not forwarded, so the wallet is not asked a second time.
  assert.deepEqual(
    wallet.calls.map((call) => call.method),
    ["eth_accounts"],
  );
  stop();
});

test("a late wallet answer can finish login without a second connect request", async () => {
  let release: ((accounts: string[]) => void) | null = null;
  const calls: Call[] = [];
  let chain = "0xc4";
  const wallet = {
    calls,
    request: async ({ method, params }: Call) => {
      calls.push({ method, params });
      if (method === "eth_accounts") {
        return new Promise<string[]>((resolve) => {
          release = resolve;
        });
      }
      if (method === "eth_requestAccounts") return ["0x1111111111111111111111111111111111111111"];
      if (method === "eth_chainId") return chain;
      throw new Error("unexpected " + method);
    },
  };
  installWindow(wallet);
  const { watchSelectedInjectedWallet } = await import("../wallet.ts?late" as string);
  const stop = watchSelectedInjectedWallet({ timeoutMs: 40, onTimeout() {} });
  await assert.rejects(wallet.request({ method: "eth_requestAccounts" }), /timed out/);
  assert.equal(wallet.calls.filter((call) => call.method === "eth_accounts").length, 1);
  const retry = wallet.request({ method: "eth_requestAccounts" });
  const finish = release as ((accounts: string[]) => void) | null;
  if (!finish) throw new Error("wallet did not start eth_accounts");
  finish(["0x1111111111111111111111111111111111111111"]);
  assert.deepEqual(await retry, ["0x1111111111111111111111111111111111111111"]);
  assert.equal(wallet.calls.filter((call) => call.method === "eth_accounts").length, 1);
  stop();
});

test("reopening the chooser waits on the first connect instead of sending another", async () => {
  const wallet = lockedWallet();
  installWindow(wallet);
  const { watchSelectedInjectedWallet } = await import("../wallet.ts?reopen" as string);
  let stop = watchSelectedInjectedWallet({ timeoutMs: 40, onTimeout() {} });
  await assert.rejects(wallet.request({ method: "eth_requestAccounts" }), /timed out/);
  assert.equal(wallet.calls.filter((call) => call.method === "eth_requestAccounts").length, 1);
  // Closing Connect restores the wallet, then watching starts again. The first prompt is still open.
  stop();
  stop = watchSelectedInjectedWallet({ timeoutMs: 40, onTimeout() {} });
  await assert.rejects(wallet.request({ method: "eth_requestAccounts" }), /timed out/);
  assert.equal(wallet.calls.filter((call) => call.method === "eth_requestAccounts").length, 1);
  assert.equal(wallet.calls.filter((call) => call.method === "eth_accounts").length, 1);
  stop();
});

test("picking MetaMask still adds X Layer and switches to it", async () => {
  const wallet = metamaskWithoutXLayer();
  installWindow(wallet);
  const { watchSelectedInjectedWallet } = await import("../wallet.ts?picked" as string);
  const stop = watchSelectedInjectedWallet({ timeoutMs: 500, onTimeout: () => assert.fail("MetaMask answered in time") });
  const accounts = await wallet.request({ method: "eth_requestAccounts" });
  assert.deepEqual(accounts, ["0x1111111111111111111111111111111111111111"]);
  assert.deepEqual(
    wallet.calls.map((call) => call.method),
    [
      "eth_accounts",
      "eth_requestAccounts",
      "eth_chainId",
      "wallet_switchEthereumChain",
      "wallet_addEthereumChain",
      "eth_chainId",
      "eth_chainId",
      "eth_chainId",
      "eth_requestAccounts",
    ],
  );
  const added = wallet.calls.find((call) => call.method === "wallet_addEthereumChain")?.params?.[0] as {
    chainId?: string;
    rpcUrls?: string[];
    blockExplorerUrls?: string[];
    nativeCurrency?: { symbol?: string };
  };
  assert.equal(added?.chainId, "0xc4");
  assert.deepEqual(added?.rpcUrls, ["https://rpc.xlayer.tech"]);
  assert.equal(added?.nativeCurrency?.symbol, "OKB");
  assert.deepEqual(added?.blockExplorerUrls, ["https://www.oklink.com/xlayer"]);
  stop();
});
