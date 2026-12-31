/** scripts/pin-code-hashes.mjs, run for real against two fake X Layer nodes, in a copy of the repository. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { keccak256 } from "viem";

const REPO = path.resolve(import.meta.dirname, "../..");
const codeAt = (address) => `0x60${address.slice(2).toLowerCase()}`;

async function node(answer = codeAt, chainId = "0xc4") {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (part) => (body += part));
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result: method === "eth_chainId" ? chainId : answer(params[0]) }));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

function copy() {
  const dir = mkdtempSync(path.join(REPO, "web/test/.pins-"));
  mkdirSync(path.join(dir, "scripts"));
  mkdirSync(path.join(dir, "web/scripts"), { recursive: true });
  cpSync(path.join(REPO, "scripts/pin-code-hashes.mjs"), path.join(dir, "scripts/pin-code-hashes.mjs"));
  cpSync(path.join(REPO, "web/scripts/ts-ext-loader.mjs"), path.join(dir, "web/scripts/ts-ext-loader.mjs"));
  cpSync(path.join(REPO, "web/lib"), path.join(dir, "web/lib"), { recursive: true });
  cpSync(path.join(REPO, "web/package.json"), path.join(dir, "web/package.json"));
  symlinkSync(path.join(REPO, "web/node_modules"), path.join(dir, "web/node_modules"), process.platform === "win32" ? "junction" : "dir");
  return dir;
}
const run = (dir, urls, ...more) =>
  new Promise((done) => {
    execFile("node", ["scripts/pin-code-hashes.mjs", ...urls.flatMap((url) => ["--rpc", url]), ...more], { cwd: dir }, (error, stdout, stderr) => done({ code: error?.code ?? 0, stdout, stderr }));
  });

test("pinning writes one hash for every contract, twice gives the same file, and nothing is written when nodes differ", async () => {
  const dir = copy();
  const file = path.join(dir, "web/lib/codeHashes.ts");
  const [a, b, liar, other, empty] = await Promise.all([node(), node(), node((at) => codeAt(at) + "00"), node(codeAt, "0x1"), node(() => "0x")]);
  try {
    const before = readFileSync(file, "utf8");
    for (const [urls, why] of [[[a.url], /two --rpc urls/], [[a.url, a.url], /two --rpc urls/], [[a.url, liar.url], /disagree/], [[a.url, other.url], /not X Layer/], [[a.url, empty.url], /no code/]]) {
      const bad = await run(dir, urls, "--write");
      assert.equal(bad.code, 1);
      assert.match(bad.stderr, why);
      assert.equal(readFileSync(file, "utf8"), before);
    }
    assert.equal((await run(dir, [a.url])).code, 0);
    assert.equal(readFileSync(file, "utf8"), before, "printing changes nothing");

    const good = await run(dir, [a.url, b.url], "--write");
    assert.equal(good.code, 0, good.stderr);
    const saved = readFileSync(file, "utf8");
    const { PINNED_CODE_HASHES } = await import(pathToFileURL(file).href);
    // The contracts of every version the site knows, from the suite list rather than from the script under test.
    const list = `const { ALL_SUITES } = await import(${JSON.stringify(pathToFileURL(path.join(dir, "web/lib/suites.ts")).href)}); console.log(JSON.stringify(ALL_SUITES.flatMap((s) => [s.factory, s.feeRouter, s.lpLocker, s.taxRouter, s.dividendFactory])))`;
    const suites = JSON.parse(await new Promise((done) => execFile("node", ["--input-type=module", "-e", `import { register } from "node:module"; register("./scripts/ts-ext-loader.mjs", ${JSON.stringify(pathToFileURL(path.join(dir, "web") + path.sep).href)}); ` + list], { cwd: path.join(dir, "web") }, (_e, out) => done(out))));
    const wanted = [...suites, "0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA"];
    assert.ok(suites.length >= 5);
    for (const address of wanted) assert.equal(PINNED_CODE_HASHES[address.toLowerCase()], keccak256(codeAt(address)), address);
    assert.equal(Object.keys(PINNED_CODE_HASHES).length, wanted.length);
    assert.equal((await run(dir, [a.url, b.url], "--write")).code, 0);
    assert.equal(readFileSync(file, "utf8"), saved);
  } finally {
    for (const each of [a, b, liar, other, empty]) each.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
