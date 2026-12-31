#!/usr/bin/env node
/**
 * Writes contracts/test/fixtures/burn-map/orders.json: ML-DSA-65 keys and signed Burn Map orders for the Foundry tests
 * and for check-verifier.mjs. The order hash is encoded here on its own, not read from the contract, so the tests also
 * compare two independent encodings. Every signature is checked with the library before it is written.
 *
 * The keys are derived from public strings. They are test keys and must never command a real chest.
 *
 * Usage (the library is not a dependency of this repository):
 *   mkdir -p /tmp/ml-dsa && cd /tmp/ml-dsa && npm init -y && npm install @noble/post-quantum@0.7.1 @noble/hashes@2.4.0
 *   node scripts/burn-map/make-order-fixtures.mjs --lib /tmp/ml-dsa
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const at = process.argv.indexOf("--lib");
if (at < 0 || !process.argv[at + 1]) throw new Error("--lib <folder with node_modules> is required");
const require = createRequire(path.resolve(process.argv[at + 1], "package.json"));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { ml_dsa65 } = await load("@noble/post-quantum/ml-dsa.js");
const { keccak_256, sha3_256 } = await load("@noble/hashes/sha3.js");

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../contracts/test/fixtures/burn-map/orders.json");
/** First contract of the deployer 0x...0C0DE1, which the tests use, and an address that is not the contract. */
const CONTRACT = "0xdA3E6E281E2783e79B26fdF4b5b797accBBCAb39";
const OTHER_CONTRACT = "0x00000000000000000000000000000000DeaDBeef";
const DEADLINE = 2_000_000_000n;
const OKB = 10n ** 18n;

const text = (s) => new TextEncoder().encode(s);
const hex = (b) => "0x" + Buffer.from(b).toString("hex");
const word = (v) => Buffer.from(BigInt(v).toString(16).padStart(64, "0"), "hex");
const none = new Uint8Array(0);

const keys = Object.fromEntries(["A", "B"].map((k) => [k, ml_dsa65.keygen(sha3_256(text(`OKPad Burn Map test commander ${k}`)))]));

function digest(o) {
  const words = [o.chainId, o.contract, o.id, o.tile, o.spend, o.minCoinsOut, o.nonce, o.deadline].map(word);
  return keccak_256(Buffer.concat([keccak_256(text("OKPad Burn Map order v1")), ...words]));
}

function order(name, change = {}, { key = "A", context = none, extraEntropy = false } = {}) {
  const o = {
    chainId: 196n, contract: CONTRACT, id: 1n, tile: 7n, spend: OKB / 100n, minCoinsOut: 1n, nonce: 0n, deadline: DEADLINE, ...change,
  };
  const hash = digest(o);
  const signature = ml_dsa65.sign(hash, keys[key].secretKey, { context, extraEntropy });
  const valid = ml_dsa65.verify(signature, hash, keys[key].publicKey, { context: none });
  if (valid !== (context.length === 0)) throw new Error(`${name}: unexpected result of the library`);
  return [name, { key, valid, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])), digest: hex(hash), signature: hex(signature) }];
}

const orders = Object.fromEntries([
  order("first"),
  order("firstSignedAgain", {}, { extraEntropy: sha3_256(text("second signature")) }),
  order("second", { tile: 8n, nonce: 1n }),
  order("chestTwo", { id: 2n }),
  order("signedByOther", {}, { key: "B" }),
  order("afterChange", { nonce: 1n }, { key: "B" }),
  order("otherChain", { chainId: 1952n }),
  order("otherContract", { contract: OTHER_CONTRACT }),
  order("withContext", {}, { context: text("OKPad") }),
  order("large", { spend: OKB, minCoinsOut: 0n }),
  order("tooManyCoins", { minCoinsOut: 10n ** 30n }),
  order("belowPrice", { spend: OKB / 1000n }),
]);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ note: "Test keys only. Written by scripts/burn-map/make-order-fixtures.mjs", keyA: hex(keys.A.publicKey), keyB: hex(keys.B.publicKey), orders }, null, 1) + "\n");
console.log(`Wrote ${Object.keys(orders).length} orders to ${OUT}`);
