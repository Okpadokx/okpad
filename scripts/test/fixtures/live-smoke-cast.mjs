#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const repo = process.env.MOCK_REPO;
const { keccak256, checksumAddress } = await import(path.join(repo, "scripts/live-smoke/salt.mjs"));
const factoryData = JSON.parse(fs.readFileSync(path.join(repo, "deployments/xlayer-196-v1-6.json"), "utf8")).contracts;
const factory = factoryData.DirectLaunchFactory;
const deployer = factoryData.LaunchpadTokenDeployer;
const wallet = "0x1111111111111111111111111111111111111111";
const wokb = "0xe538905cf8410324e03a5a23c1c177a474d59b2b";
const key = process.env.LIVE_SMOKE_PRIVATE_KEY;
const args = process.argv.slice(2);
const mode = process.env.MOCK_MODE || "";
const dir = process.env.MOCK_DIR;
const statePath = path.join(dir, "state.json");
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) :
  { tokens: 0, wokb: 0, fees: 0, claimed: false };
const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const word = (v) => Buffer.from(BigInt(v).toString(16).padStart(64, "0"), "hex");
const str = (v) => {
  const b = Buffer.from(v);
  return Buffer.concat([word(b.length), b, Buffer.alloc((32 - b.length % 32) % 32)]);
};
const save = () => fs.writeFileSync(statePath, JSON.stringify(state));
const json = (v) => console.log(JSON.stringify([v]));

fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify(args.map(a => eq(a, key) ? "[omitted]" : a)) + "\n");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function predict(creator, name, symbol, salt) {
  const config = fs.readFileSync(path.join(repo, "web/lib/config.ts"), "utf8");
  const code = /LAUNCHPAD_TOKEN_CREATION_CODE\b[^=]*=\s*"0x([0-9a-f]+)"/i.exec(config)[1];
  const n = str(name), s = str(symbol);
  const init = Buffer.concat([Buffer.from(code, "hex"), word(96), word(96 + n.length), word(factory), n, s]);
  const effective = keccak256(Buffer.concat([word(creator), Buffer.from(salt.slice(2), "hex"), word(process.env.MOCK_NONCE || "3")]));
  return checksumAddress("0x" + keccak256(Buffer.concat([
    Buffer.from([255]), Buffer.from(deployer.slice(2), "hex"), effective, keccak256(init),
  ])).subarray(12).toString("hex"));
}

function tokenInfo() {
  let metadata = state.metadata;
  if (mode.startsWith("mismatch:")) {
    const parsed = JSON.parse(metadata);
    parsed[mode.split(":")[1]] = "https://example.invalid/different";
    metadata = JSON.stringify(parsed, null, 2);
  } else if (mode === "missing-field") {
    const parsed = JSON.parse(metadata);
    delete parsed.image;
    metadata = JSON.stringify(parsed);
  } else if (mode === "reordered") {
    metadata = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(metadata)).reverse()), null, 2);
  } else if (mode === "invalid-json") {
    metadata = "not json";
  }
  const head = Array.from({ length: 15 }, () => word(0));
  head[0] = word(state.token);
  head[1] = word(wallet);
  head[2] = word(wallet);
  const n = str(state.name), s = str(state.symbol), m = str(metadata);
  head[3] = word(480);
  head[4] = word(480 + n.length);
  head[5] = word(480 + n.length + s.length);
  const result = Buffer.concat([word(32), ...head, n, s, m]);
  return "0x" + (mode === "truncated" ? result.subarray(0, 100) : result).toString("hex");
}

if (args[0] === "wallet" && args[1] === "address") {
  console.log(wallet);
  process.exit(0);
}
const rpcIndex = args.indexOf("--rpc-url");
if (rpcIndex < 0 || args[rpcIndex + 1] !== "offline://smoke") fail("unexpected RPC");

if (args[0] === "chain-id") {
  console.log("196");
} else if (args[0] === "balance") {
  console.log(state.claimed ? "1005" : "1000");
} else if (args[0] === "call") {
  const target = args[1];
  if (args[2] === "--data") {
    const data = args[3];
    if (!eq(target, factory) || !state.token ||
        data.toLowerCase() !== "0x1f69565f" + word(state.token).toString("hex")) fail("unexpected raw call");
    console.log(tokenInfo());
    process.exit(0);
  }
  const signature = args[2];
  if (eq(target, factory) && signature === "creatorNonce(address)(uint256)") {
    json(process.env.MOCK_NONCE || "3");
  } else if (eq(target, factory) && signature === "tokenDeployer()(address)") {
    json(deployer);
  } else if (eq(target, factory) && signature === "predictToken(address,string,string,bytes32)(address)") {
    json(mode === "prediction-mismatch" ? wallet : predict(args[3], args[4], args[5], args[6]));
  } else if (eq(target, factory) && signature === "launchFeeOKB()(uint256)") {
    json("10000000000000000");
  } else if (signature === "balanceOf(address)(uint256)" && eq(target, state.token)) {
    json(String(state.tokens));
  } else if (signature === "balanceOf(address)(uint256)" && eq(target, wokb)) {
    json(String(state.wokb));
  } else if (eq(target, factoryData.FeeRouter) && signature === "creatorFees(address)(uint256)") {
    json(String(state.fees));
  } else {
    fail("unexpected call: " + target + " " + signature);
  }
} else if (args[0] === "send") {
  const index = args.indexOf("--json") + 1;
  const target = args[index];
  const signature = args[index + 1] || "";
  const values = args.slice(index + 2);
  if (mode === "send-error") {
    console.log("send output " + key);
    fail("send failed with " + key + " and " + key.slice(2).toUpperCase());
  }
  let logs = [];
  if (eq(target, factory) && signature.startsWith("launch(")) {
    state.name = values[0];
    state.symbol = values[1];
    state.metadata = values[2];
    state.salt = values[5];
    state.token = predict(wallet, state.name, state.symbol, state.salt);
    logs = [{
      address: factory,
      topics: ["0x960117d9fa918d6b1620adc356dd137a62564c22bf2a785e1a96cb5985bbfcb5", "0x" + word(state.token).toString("hex")],
    }];
  } else if (signature.startsWith("exactInputSingle(")) {
    const parts = values[0].replace(/^\(|\)$/g, "").split(",");
    if (eq(parts[0], wokb)) {
      state.tokens += 100;
    } else if (eq(parts[0], state.token)) {
      state.tokens -= 100;
      state.wokb += 90;
    } else fail("unexpected swap");
  } else if (signature.startsWith("approve(")) {
    // Approval does not change balances.
  } else if (signature.startsWith("collectFeesForToken(")) {
    state.fees = 5;
  } else if (signature === "claimCreatorFees()") {
    state.fees = 0;
    state.claimed = true;
  } else fail("unexpected send: " + signature);
  save();
  console.log(JSON.stringify({ transactionHash: "0x" + "ab".repeat(32), status: "0x1", logs }));
} else {
  fail("unexpected cast command: " + args[0]);
}
