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
  assert.match(RUN, /node "\$HERE\/salt.mjs" calldata "\$TOKEN"/);
  assert.doesNotMatch(RUN, /metadataURI\(\)/);
});
