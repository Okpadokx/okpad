/** Orders signed on the site must be the ones BurnMapCommand accepts: compared with the fixtures the contract tests run on. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { hexToBytes, keccak256, stringToBytes, type Address, type Hex } from "viem";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { sha3_256 } = await import("@noble/hashes/sha3");
const { createKey, forgetKey, keyFile, readKey, rememberedKey, rememberKey, signOrder, verifyOrder } = await import("../commanderKey.ts");
const { orderFromText, orderHash, orderToText } = await import("../chestOrder.ts");
import type { Order } from "../chestOrder.ts";

type Row = { key: "A" | "B"; valid: boolean; chainId: string; contract: Address; id: string; tile: string; spend: string; minCoinsOut: string; nonce: string; deadline: string; digest: Hex; signature: Hex };
const file = JSON.parse(readFileSync(new URL("../../../contracts/test/fixtures/burn-map/orders.json", import.meta.url), "utf8")) as { keyA: Hex; keyB: Hex; orders: Record<string, Row> };
const rows = Object.entries(file.orders);
const orderOf = (row: Row): Order => ({ chest: BigInt(row.id), tile: Number(row.tile), spend: BigInt(row.spend), minCoinsOut: BigInt(row.minCoinsOut), nonce: BigInt(row.nonce), deadline: BigInt(row.deadline) });
/** The fixtures' own test keys, made from public strings the way scripts/burn-map/make-order-fixtures.mjs makes them. */
const code = (name: "A" | "B") => "okpad-commander-" + Buffer.from(sha3_256(stringToBytes(`OKPad Burn Map test commander ${name}`))).toString("hex");

test("the site's order hash is the contract's, and an order for another chain differs", () => {
  assert.ok(rows.length >= 12);
  for (const [name, row] of rows) assert.equal(orderHash(row.contract, orderOf(row)) === row.digest, row.chainId === "196", name);
});

test("the site accepts exactly the fixture signatures the contract accepts on X Layer", () => {
  for (const [name, row] of rows) {
    const publicKey = row.key === "A" ? file.keyA : file.keyB;
    assert.equal(verifyOrder({ ...orderOf(row), contract: row.contract, publicKey, signature: row.signature }), row.valid && row.chainId === "196", name);
  }
  // Signed with a context string: the precompile takes none, so it must fail here too.
  assert.equal(file.orders.withContext!.valid, false);
});

test("the same key code gives the contract's public key, and its signature passes", () => {
  for (const name of ["A", "B"] as const) {
    const publicKey = name === "A" ? file.keyA : file.keyB;
    const key = readKey(code(name))!;
    assert.equal(key.publicKey, publicKey);
    assert.equal(key.keyHash, keccak256(publicKey));
  }
  const row = file.orders.first!;
  const signed = signOrder(code("A"), row.contract, orderOf(row));
  assert.equal(hexToBytes(signed.signature).length, 3_309);
  assert.equal(verifyOrder(signed), true);
  assert.equal(verifyOrder({ ...signed, signature: file.orders.second!.signature }), false);
});

test("changing any part of a signed order breaks it", () => {
  const row = file.orders.first!;
  const signed = { ...orderOf(row), contract: row.contract, publicKey: file.keyA, signature: row.signature };
  const changes = { chest: 2n, tile: 8, spend: 1n, minCoinsOut: 2n, nonce: 1n, deadline: 1n, contract: file.orders.otherContract!.contract, publicKey: file.keyB, signature: (row.signature.slice(0, -2) + "ff") as Hex };
  for (const [field, value] of Object.entries(changes)) assert.equal(verifyOrder({ ...signed, [field]: value }), false, field);
});

test("a signed order survives as text and link, and holds no secret", () => {
  const signed = signOrder(code("A"), file.orders.first!.contract, orderOf(file.orders.first!));
  const text = orderToText(signed);
  assert.deepEqual(orderFromText(text), signed);
  assert.deepEqual(orderFromText(`https://okpad.family/map/chests#order=${text}`), signed);
  assert.deepEqual(orderFromText(`\n here it is: ${text.slice(0, 900)}\n${text.slice(900)} \n`), signed);
  assert.ok(!text.includes(code("A").slice(-64)));
  for (const bad of ["", "hello", text.slice(0, -4), text + "AAAA", text.replace("okpad-order-1.", "okpad-order-2."), code("A")]) assert.equal(orderFromText(bad), null, bad.slice(0, 30));
});

test("keys: random, read back from the saved file, remembered only on request, and never half read", () => {
  const key = createKey();
  assert.notEqual(key.code, createKey().code);
  const saved = keyFile(key, "Coin: CAT");
  assert.deepEqual(readKey(saved), key);
  assert.match(saved, /profit/);
  assert.match(saved, /OKPad has no copy/);
  for (const bad of ["", "okpad-commander-12", key.code + "0", key.publicKey, "0x" + key.code.slice(-64)]) assert.equal(readKey(bad), null);
  const box = new Map<string, string>();
  const storage = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k) };
  assert.equal(rememberedKey(key.keyHash, storage), null);
  assert.equal(rememberKey(key, storage), true);
  assert.deepEqual(rememberedKey(key.keyHash, storage), key);
  forgetKey(key.keyHash, storage);
  assert.equal(box.size, 0);
});
