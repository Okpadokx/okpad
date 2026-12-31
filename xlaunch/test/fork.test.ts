import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { handleMention } from "../src/service.js";
import { emptyStore } from "../src/store.js";
import { mockXClient } from "../src/xapi.js";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;
const PORT = 18548;
const LOCAL = `http://127.0.0.1:${PORT}`;

async function waitForRpc(url: string) {
  const start = Date.now();
  while (Date.now() - start < 60_000) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("anvil fork did not start");
}

test("a mocked X mention launches a real token ending in 0C0C on an X Layer fork", { timeout: 180_000 }, async (t) => {
  const child = spawn("anvil", ["--fork-url", "https://rpc.xlayer.tech", "--chain-id", "196", "--port", String(PORT), "--silent"], {
    stdio: "ignore",
  });
  const started = await new Promise<boolean>((resolve) => {
    child.once("error", () => resolve(false));
    child.once("spawn", () => resolve(true));
  });
  if (!started) {
    t.skip("anvil is not available");
    return;
  }
  t.after(() => child.kill("SIGTERM"));
  try {
    await waitForRpc(LOCAL);
  } catch (err) {
    child.kill("SIGTERM");
    throw err;
  }

  const account = privateKeyToAccount(KEY);
  const x = mockXClient();
  const store = emptyStore();
  const result = await handleMention(
    { id: "fork-1", authorId: "x-user-1", text: "@okpadfamily launch Fork Post FPOST" },
    {
      x,
      store,
      rpcUrl: LOCAL,
      privateKey: KEY,
      feeWallet: account.address,
      enabled: true,
    },
  );
  assert.equal(result.status, "launched");
  if (result.status !== "launched") return;
  assert.equal(result.token.endsWith("0C0C"), true);
  assert.equal(x.replies.length, 1);
  assert.match(x.replies[0]!.text, new RegExp(result.token));
  console.log("xlaunch fork token", result.token);
  console.log("xlaunch fork reply", x.replies[0]!.text);
});
