/**
 * Guards and a local anvil-fork rehearsal for moving V1.5 and V1.6 ownership to a Safe.
 * The fork test skips when anvil is missing or the X Layer RPC cannot be reached.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { currentOwner, loadTargets } from "../v16/safe-ownership.mjs";

const REPO = path.resolve(import.meta.dirname, "../..");
const TRANSFER = path.join(REPO, "scripts/v16/transfer-ownership-to-safe.mjs");
const CHECK = path.join(REPO, "scripts/v16/check-ownership-safe.mjs");
const SAFE = "0x1111111111111111111111111111111111111111";

function run(script, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn("node", [script, ...args], { env: { ...process.env, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

function listen(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

function jsonRpc(handler) {
  return (req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const msg = JSON.parse(body);
      const result = handler(msg);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...result }));
    });
  };
}

test("loads ten ownable addresses from the deployment files", () => {
  const rows = loadTargets();
  assert.equal(rows.length, 10);
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, "deployments/xlayer-196.json"), "utf8"));
  assert.equal(rows[0].address, manifest.contracts.DirectLaunchFactory.toLowerCase());
  assert.equal(rows[5].address, manifest.previousV1_5.contracts.DirectLaunchFactory.toLowerCase());
  assert.equal(manifest.deployer.toLowerCase(), currentOwner());
});

test("transfer refuses a missing Safe argument", async () => {
  const r = await run(TRANSFER, ["--rpc", "http://127.0.0.1:1"]);
  assert.equal(r.status, 2);
});

test("transfer refuses live X Layer RPC", async () => {
  const r = await run(TRANSFER, [SAFE, "--rpc", "https://rpc.xlayer.tech"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refusing non-local RPC/);
});

test("transfer refuses a non-anvil local RPC", async () => {
  const { close, url } = await listen(
    jsonRpc((msg) => {
      if (msg.method === "eth_chainId") return { result: "0xc4" };
      if (msg.method === "web3_clientVersion") return { result: "geth/v1.0.0" };
      return { error: { code: -1, message: "unexpected" } };
    }),
  );
  try {
    const r = await run(TRANSFER, [SAFE, "--rpc", url]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /RPC is not anvil/);
  } finally {
    await close();
  }
});

test("check does not PASS when pendingOwner reads fail with a transient RPC error", async () => {
  const ownerWord = "0x" + SAFE.slice(2).padStart(64, "0");
  const { close, url } = await listen(
    jsonRpc((msg) => {
      if (msg.method === "eth_chainId") return { result: "0xc4" };
      if (msg.method === "eth_call") {
        const data = msg.params[0].data;
        if (data.startsWith("0x8da5cb5b")) return { result: ownerWord };
        if (data.startsWith("0xe30c3978")) return { error: { code: -32005, message: "rate limited" } };
      }
      return { error: { code: 3, message: "execution reverted" } };
    }),
  );
  try {
    const r = await run(CHECK, [SAFE, "--rpc", url]);
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /RESULT: PASS/);
    assert.doesNotMatch(r.stdout, /one-step/);
  } finally {
    await close();
  }
});

test("check fails when owners are still the current EOA", async () => {
  const ownerWord = "0x" + currentOwner().slice(2).padStart(64, "0");
  const { close, url } = await listen(
    jsonRpc((msg) => {
      if (msg.method === "eth_chainId") return { result: "0xc4" };
      if (msg.method === "eth_call") {
        const data = msg.params[0].data;
        if (data.startsWith("0x8da5cb5b")) return { result: ownerWord };
        if (data.startsWith("0xe30c3978")) return { result: "0x" + "0".repeat(64) };
      }
      return { error: { code: 3, message: "execution reverted" } };
    }),
  );
  try {
    const r = await run(CHECK, [SAFE, "--rpc", url]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /RESULT: FAIL|FAIL/);
    assert.match(r.stderr, /RESULT: FAIL/);
  } finally {
    await close();
  }
});

async function hasAnvil() {
  return new Promise((resolve) => {
    const child = spawn("anvil", ["--version"]);
    child.on("error", () => resolve(false));
    child.on("close", (status) => resolve(status === 0));
  });
}

async function rpcReachable() {
  try {
    const res = await fetch("https://rpc.xlayer.tech", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    });
    const body = await res.json();
    return body.result === "0xc4";
  } catch {
    return false;
  }
}

test("anvil fork moves every V1.5 and V1.6 owner to a Safe", { timeout: 180000 }, async (t) => {
  if (!(await hasAnvil()) || !(await rpcReachable())) {
    t.skip("anvil or X Layer RPC is not available");
    return;
  }
  const port = 18556 + Math.floor(Math.random() * 1000);
  const child = spawn("bash", [path.join(REPO, "scripts/rehearsal/safe-ownership-anvil.sh")], {
    cwd: REPO,
    env: { ...process.env, PORT: String(port), PATH: process.env.PATH },
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const status = await new Promise((resolve) => child.on("close", resolve));
  assert.equal(status, 0, out);
  assert.match(out, /REHEARSAL PASS/);
  assert.match(out, /RESULT: PASS  10 contracts owned by/);
});
