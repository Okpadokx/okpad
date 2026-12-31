/** MetaMask does not ship X Layer. Connecting must add chain 196, and a wrong network must offer a switch. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

type Call = { method: string; params?: unknown[] };

function missingXLayerProvider(options: { addSwitches?: boolean } = {}) {
  const calls: Call[] = [];
  let chain = "0x1";
  const added = { current: false };
  const provider = {
    calls,
    request: async ({ method, params }: Call) => {
      calls.push({ method, params });
      if (method === "eth_chainId") return chain;
      if (method === "wallet_switchEthereumChain") {
        const next = (params?.[0] as { chainId?: string } | undefined)?.chainId;
        if (!added.current) {
          const err = new Error('Unrecognized chain ID "0xc4". Try adding the chain using wallet_addEthereumChain first.') as Error & {
            code: number;
          };
          err.code = 4902;
          throw err;
        }
        if (next) chain = next;
        return null;
      }
      if (method === "wallet_addEthereumChain") {
        added.current = true;
        if (options.addSwitches !== false) chain = "0xc4";
        return null;
      }
      throw new Error("unexpected " + method);
    },
  };
  return provider;
}

test("X Layer add-chain params are chain 196, rpc.xlayer.tech, OKB, and oklink", async () => {
  const { addEthereumChainParams } = await import("../chains.ts");
  assert.deepEqual(addEthereumChainParams("mainnet"), {
    chainId: "0xc4",
    chainName: "X Layer",
    nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
    rpcUrls: ["https://rpc.xlayer.tech"],
    blockExplorerUrls: ["https://www.oklink.com/xlayer"],
  });
});

test("Privy supported chain uses the same X Layer add params", async () => {
  const { xlayerMainnet } = await import("../privy.ts");
  assert.equal(xlayerMainnet.id, 196);
  assert.equal(xlayerMainnet.name, "X Layer");
  assert.deepEqual(xlayerMainnet.nativeCurrency, { name: "OKB", symbol: "OKB", decimals: 18 });
  assert.deepEqual(xlayerMainnet.rpcUrls.default.http, ["https://rpc.xlayer.tech"]);
  assert.equal(xlayerMainnet.blockExplorers?.default.url, "https://www.oklink.com/xlayer");
  const bridge = read("components/PrivyBridge.tsx");
  assert.match(bridge, /defaultChain: xlayerMainnet/);
  assert.match(bridge, /supportedChains: \[xlayerMainnet\]/);
});

test("a wallet without X Layer is asked to add it, then switched onto 196", async () => {
  const provider = missingXLayerProvider();
  const { switchOrAddChain } = await import("../wallet.ts");
  await switchOrAddChain(provider, "mainnet");
  assert.deepEqual(
    provider.calls.map((call) => call.method),
    ["wallet_switchEthereumChain", "wallet_addEthereumChain", "eth_chainId", "eth_chainId"],
  );
  assert.deepEqual(provider.calls[1]?.params, [
    {
      chainId: "0xc4",
      chainName: "X Layer",
      nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
      rpcUrls: ["https://rpc.xlayer.tech"],
      blockExplorerUrls: ["https://www.oklink.com/xlayer"],
    },
  ]);
});

test("adding X Layer still switches when the wallet stays on the old chain", async () => {
  const provider = missingXLayerProvider({ addSwitches: false });
  const { switchOrAddChain } = await import("../wallet.ts?add-stays" as string);
  await switchOrAddChain(provider, "mainnet");
  assert.deepEqual(
    provider.calls.map((call) => call.method),
    ["wallet_switchEthereumChain", "wallet_addEthereumChain", "eth_chainId", "wallet_switchEthereumChain", "eth_chainId"],
  );
});

test("Privy login asks the injected wallet to add X Layer instead of only switching", () => {
  const src = read("components/PrivyWalletSession.tsx");
  assert.match(src, /switchOrAddChain\(nextProvider, "mainnet"\)/);
  assert.match(src, /switchOrAddChain\(nextProvider, key\)/);
});

test("a wrong-network state shows Switch to X Layer, not an error", () => {
  const notice = read("components/WrongNetworkNotice.tsx");
  assert.match(notice, /Switch to X Layer/);
  assert.match(notice, /role="status"/);
  assert.doesNotMatch(notice, /role="alert"/);
  assert.doesNotMatch(notice, /text-sell/);
  for (const file of ["components/SiteHeader.tsx", "components/LaunchApp.tsx"]) {
    const src = read(file);
    assert.match(src, /<WrongNetworkNotice /, file);
    assert.doesNotMatch(src, /Switch to 196/, file);
    assert.doesNotMatch(src, /text-sell/, file);
  }
  assert.match(read("components/WalletControls.tsx"), /Switch to X Layer/);
});
