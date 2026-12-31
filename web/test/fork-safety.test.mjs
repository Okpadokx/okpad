import test from "node:test";
import assert from "node:assert/strict";
import { assertLocalFork } from "../scripts/fork-safety.mjs";

function metadata(result) {
  return async (_url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(JSON.parse(options.body).method, "anvil_metadata");
    return { ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result }) };
  };
}

const fork = { clientVersion: "anvil/v1.10.1", chainId: "0xc4", forkedNetwork: { chainId: "0xc4" } };

test("accepts a local Anvil fork of X Layer", async () => {
  await assertLocalFork("http://127.0.0.1:8546", metadata(fork));
  await assertLocalFork("http://[::1]:8546", metadata({ ...fork, chainId: 196, forkedNetwork: { chainId: 196 } }));
});

test("rejects non-local and redirected-looking URLs before requesting metadata", async () => {
  for (const url of [
    "https://rpc.xlayer.tech", "http://rpc.xlayer.tech:8546", "http://127.0.0.1.evil.example",
    "http://user@localhost:8546", "http://localhost:8546/proxy", "http://localhost:8546/?url=remote",
  ]) {
    await assert.rejects(assertLocalFork(url, async () => { throw new Error("unexpected request"); }), /local HTTP URL/);
  }
});

test("rejects mainnet, non-forks, and other chains", async () => {
  for (const result of [
    { ...fork, clientVersion: "geth/v1" },
    { ...fork, forkedNetwork: null },
    { ...fork, chainId: 1 },
    { ...fork, forkedNetwork: { chainId: 1 } },
  ]) {
    await assert.rejects(assertLocalFork("http://localhost:8546", metadata(result)), /Anvil fork/);
  }
});

test("rejects unavailable or invalid metadata", async () => {
  await assert.rejects(assertLocalFork("http://localhost:8546", async () => ({ ok: false })), /verify/);
  await assert.rejects(assertLocalFork("http://localhost:8546", async () => ({
    ok: true, json: async () => ({ id: 2, result: fork }),
  })), /Anvil fork/);
});
