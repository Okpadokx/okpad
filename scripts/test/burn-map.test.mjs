/**
 * Refusals of deploy-burn-map.mjs and answers of check-verifier.mjs, against a small local RPC stand-in. No chain, no keys.
 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { exportSource } from "../burn-map/source.mjs";

const REPO = path.resolve(import.meta.dirname, "../..");
const { keyA, keyB, orders } = JSON.parse(fs.readFileSync(path.join(REPO, "contracts/test/fixtures/burn-map/orders.json"), "utf8"));
const word = (n) => "0x" + String(n).padStart(64, "0");
const good = new Set(
  [[keyA, orders.first], [keyA, orders.firstSignedAgain], [keyB, orders.signedByOther]].map(([k, o]) => k + o.signature.slice(2) + o.digest.slice(2)),
);
const honest = (data) => word(good.has(data) ? 1 : 0);

async function withRpc({ chain = "0xc4", verifier = honest, host = "127.0.0.1" }, run) {
  const methods = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      methods.push(method);
      const result = { eth_chainId: chain, eth_blockNumber: "0x1", eth_estimateGas: "0x5208" }[method] ?? verifier(params[0].data);
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  await new Promise((done) => server.listen(0, host, done));
  try {
    return await run(`http://${host}:${server.address().port}`, methods);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
const node = (script, args, env = {}) =>
  new Promise((done) => {
    const { XLAYER_DEPLOYER_PRIVATE_KEY: _, ...clean } = process.env;
    execFile("node", [path.join(REPO, "scripts/burn-map", script), ...args], { env: { ...clean, ...env } }, (error, stdout, stderr) =>
      done({ code: error?.code ?? 0, text: stdout + stderr }),
    );
  });

test("check-verifier accepts a verifier that answers correctly and only sends reads", () =>
  withRpc({}, async (url, methods) => {
    const r = await node("check-verifier.mjs", ["--rpc", url]);
    assert.equal(r.code, 0, r.text);
    assert.deepEqual([...new Set(methods)].sort(), ["eth_blockNumber", "eth_call", "eth_chainId", "eth_estimateGas"]);
  }));

for (const [name, verifier] of [["no data", () => "0x"], ["always valid", () => word(1)], ["always invalid", () => word(0)]]) {
  test(`check-verifier fails when the verifier answers: ${name}`, () =>
    withRpc({ verifier }, async (url) => assert.equal((await node("check-verifier.mjs", ["--rpc", url])).code, 1)));
}

test("check-verifier gives no verdict on another chain", () =>
  withRpc({ chain: "0x1" }, async (url) => assert.equal((await node("check-verifier.mjs", ["--rpc", url])).code, 2)));

test("deploy-burn-map refuses before it builds or sends anything", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burn-map-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, "out.json");
  const refuses = async (url, args, message, env) => {
    const r = await node("deploy-burn-map.mjs", ["--commit", "HEAD", "--rpc", url, "--out", out, ...args], env);
    assert.equal(r.code, 1, r.text);
    assert.match(r.text, message);
  };
  const key = { XLAYER_DEPLOYER_PRIVATE_KEY: "11".repeat(32) };
  await withRpc({}, async (url) => {
    await refuses(url, ["--allow-live"], /only applies together with --broadcast/);
    await refuses(url, ["--nonsense"], /Unknown or incomplete argument/);
    await refuses(url, ["--broadcast"], /XLAYER_DEPLOYER_PRIVATE_KEY must be set/);
  });
  await withRpc({ host: "127.0.0.2" }, (url) => refuses(url, ["--broadcast"], /without --allow-live/, key));
  await withRpc({ chain: "0x1" }, (url) => refuses(url, [], /Expected chain 196/));
  await withRpc({ verifier: () => "0x" }, (url) => refuses(url, ["--broadcast"], /nothing was deployed/, key));
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.mkdirSync(`${out}.broadcast`);
  await withRpc({}, (url) => refuses(url, ["--broadcast"], /earlier broadcast did not finish/, key));
  fs.writeFileSync(out, "{}");
  await withRpc({}, (url) => refuses(url, [], /already exists/));
});

test("deploy-burn-map keeps to its spending limit and to a live precompile", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burn-map-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const deploy = (url, ...args) => node("deploy-burn-map.mjs", ["--commit", "HEAD", "--rpc", url, "--out", path.join(dir, "out.json"), ...args], { XLAYER_DEPLOYER_PRIVATE_KEY: "11".repeat(32) });
  await withRpc({ host: "127.0.0.2" }, async (url) => assert.match((await deploy(url, "--broadcast", "--allow-live", "--skip-verifier-check")).text, /works on a local RPC only/));
  await withRpc({}, async (url, methods) => {
    assert.match((await deploy(url, "--broadcast", "--max-spend-okb", "0.011")).text, /can't be more than 0\.01/);
    assert.match((await deploy(url, "--broadcast", "--max-spend-okb", "1e-3")).text, /plain number/);
    assert.match((await deploy(url, "--finish")).text, /Nothing to finish/);
    assert.match((await deploy(url, "--finish", "--broadcast")).text, /sends nothing/);
    assert.equal(methods.includes("eth_sendRawTransaction"), false);
  });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("the source comes from the commit and the library commits it pins, not from the working folder", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burn-map-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (at, ...args) => execFileSync("git", ["-C", at, "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { encoding: "utf8" }).trim();
  const make = (at, files) => {
    fs.mkdirSync(at, { recursive: true });
    git(at, "init", "-q");
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(at, name)), { recursive: true });
      fs.writeFileSync(path.join(at, name), text);
    }
    git(at, "add", "-A");
    git(at, "commit", "-qm", "first");
    return git(at, "rev-parse", "HEAD");
  };
  const repo = path.join(dir, "repo");
  make(repo, { "contracts/src/A.sol": "a", "contracts/script/S.sol": "s", "contracts/foundry.toml": "f", "contracts/remappings.txt": "r", "deployments/d.json": "{}" });
  const commits = {};
  for (const name of ["forge-std", "openzeppelin-contracts"]) {
    const lib = path.join(dir, "elsewhere", name);
    commits[name] = make(lib, { "src/L.sol": "pinned" });
    fs.writeFileSync(path.join(lib, "src/L.sol"), "changed by hand");
    fs.mkdirSync(path.join(repo, "contracts/lib"), { recursive: true });
    git(repo, "update-index", "--add", "--cacheinfo", `160000,${commits[name]},contracts/lib/${name}`);
    fs.symlinkSync(lib, path.join(repo, "contracts/lib", name)); // a linked library is fine too
  }
  git(repo, "commit", "-qm", "libraries");
  fs.writeFileSync(path.join(repo, "contracts/src/A.sol"), "changed by hand");
  const out = path.join(dir, "out");
  assert.deepEqual(exportSource("HEAD", out, repo), commits);
  assert.equal(fs.readFileSync(path.join(out, "contracts/src/A.sol"), "utf8"), "a");
  for (const name of Object.keys(commits)) assert.equal(fs.readFileSync(path.join(out, "contracts/lib", name, "src/L.sol"), "utf8"), "pinned");

  git(repo, "update-index", "--cacheinfo", `160000,${"12".repeat(20)},contracts/lib/forge-std`);
  git(repo, "commit", "-qm", "another version that is not here");
  assert.throws(() => exportSource("HEAD", path.join(dir, "out2"), repo), /forge-std is not at the pinned commit 1212121212.*git submodule update --init/);
});

test("live-check refuses unclear or unguarded calls", async () => {
  const two = ["--map", "0x" + "11".repeat(20), "--command", "0x" + "22".repeat(20)];
  for (const [args, message] of [
    [[], /either --deployment <file> or both/],
    [[...two, "--rpc", "https://one.example"], /different hosts/],
    [[...two, "--take-tile", "7"], /needs --take-tile, --coin and --max-spend-okb/],
    [[...two, "--allow-live"], /only applies together with --take-tile/],
    [[...two, "--take-tile", "100", "--coin", "0x" + "33".repeat(20), "--max-spend-okb", "0.006"], /from 0 to 99/],
  ]) {
    const r = await node("live-check.mjs", args);
    assert.equal(r.code, 2, r.text);
    assert.match(r.text, message);
  }
});
