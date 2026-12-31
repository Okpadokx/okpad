/** Live smoke helpers must reuse Foundry results as plain values. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const REPO = path.resolve(import.meta.dirname, "../..");
const SMOKE = path.join(REPO, "scripts/live-smoke");
const RUN = fs.readFileSync(path.join(SMOKE, "run.sh"), "utf8");

function decode(raw) {
  return spawnSync("python3", [path.join(SMOKE, "decode_cast.py")], {
    input: raw,
    encoding: "utf8",
  });
}

test("cast JSON integers and strings decode to plain values", () => {
  const fee = decode('[\n  "10000000000000000"\n]\n');
  assert.equal(fee.status, 0, fee.stderr);
  assert.equal(fee.stdout, "10000000000000000\n");
  assert.equal(BigInt(fee.stdout.trim()), 10000000000000000n);

  const meta = '{"description":"live smoke","image":"https://okpad.family/og.jpg"}';
  const encoded = decode(JSON.stringify([meta]) + "\n");
  assert.equal(encoded.status, 0, encoded.stderr);
  assert.equal(encoded.stdout, meta + "\n");
  assert.equal(JSON.parse(encoded.stdout).description, "live smoke");
});

test("default cast output is rejected instead of being reused", () => {
  const hinted = decode("10000000000000000 [1e16]\n");
  assert.notEqual(hinted.status, 0);
  const quoted = decode('"{\\"description\\":\\"live smoke\\"}"\n');
  assert.notEqual(quoted.status, 0);
});

test("the smoke script decodes every reused call and does not strip quotes by hand", () => {
  assert.match(RUN, /cast call "\$@" --rpc-url "\$RPC" --json \| python3 "\$HERE\/decode_cast.py"/);
  assert.match(RUN, /--value "\$FEE"/);
  assert.doesNotMatch(RUN, /ONCHAIN_META#/);
  assert.doesNotMatch(RUN, /FEE="\$\(cast call/);
  assert.match(RUN, /FEE="\$\(call "\$FACTORY" "launchFeeOKB\(\)\(uint256\)"\)"/);
  assert.match(RUN, /BEFORE_TOKENS="\$\(call "\$TOKEN" "balanceOf\(address\)\(uint256\)" "\$WALLET"\)"/);
  assert.match(RUN, /ONCHAIN_META="\$\(call "\$TOKEN" "metadataURI\(\)\(string\)"\)"/);
});

test("live launch fee decodes from cast JSON to a plain integer", { timeout: 30_000 }, () => {
  const rpc = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, "deployments/xlayer-196-v1-6.json"), "utf8"));
  const factory = manifest.contracts.DirectLaunchFactory;
  const plain = spawnSync("cast", ["call", factory, "launchFeeOKB()(uint256)", "--rpc-url", rpc], { encoding: "utf8" });
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /\[1e16\]/);

  const json = spawnSync("cast", ["call", factory, "launchFeeOKB()(uint256)", "--rpc-url", rpc, "--json"], { encoding: "utf8" });
  assert.equal(json.status, 0, json.stderr);
  const decoded = decode(json.stdout);
  assert.equal(decoded.status, 0, decoded.stderr);
  assert.equal(decoded.stdout.trim(), "10000000000000000");
});
