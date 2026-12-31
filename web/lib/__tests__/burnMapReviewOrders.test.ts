/** War chest orders: the site, the contract's fixtures and the signature library must agree. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import type { Address, Hex } from "viem";
import { priceAt } from "../burnMap.ts";
import { readKey, signOrder, verifyOrder } from "../commanderKey.ts";
import { orderFromText, orderHash, orderToText } from "../chestOrder.ts";

type Row = Record<"key" | "chainId" | "id" | "tile" | "spend" | "minCoinsOut" | "nonce" | "deadline", string> & { valid: boolean; contract: Address; digest: Hex; signature: Hex };
const file = new URL("../../../contracts/test/fixtures/burn-map/orders.json", import.meta.url);
const { keyA, keyB, orders } = JSON.parse(fs.readFileSync(file, "utf8")) as { keyA: Hex; keyB: Hex; orders: Record<string, Row> };
const read = (o: Row) => ({ chest: BigInt(o.id), tile: Number(o.tile), spend: BigInt(o.spend), minCoinsOut: BigInt(o.minCoinsOut), nonce: BigInt(o.nonce), deadline: BigInt(o.deadline) });

test("the site's order hash and signature check match every order of the contract tests", () => {
  for (const [name, o] of Object.entries(orders)) {
    const here = o.chainId === "196";
    assert.equal(orderHash(o.contract, read(o)) === o.digest, here, name);
    const signed = { ...read(o), contract: o.contract, publicKey: o.key === "A" ? keyA : keyB, signature: o.signature };
    assert.equal(verifyOrder(signed), here && o.valid, name);
  }
});

test("an order signed on the site is bound to every field", () => {
  const code = "okpad-commander-" + "ab".repeat(32);
  const order = signOrder(code, orders.first!.contract, read(orders.first!));
  assert.equal(order.publicKey, readKey(code)!.publicKey);
  assert.ok(verifyOrder(order));
  assert.deepEqual(orderFromText(orderToText(order)), order);
  for (const field of ["chest", "spend", "minCoinsOut", "nonce", "deadline"] as const) assert.equal(verifyOrder({ ...order, [field]: order[field] + 1n }), false, field);
  assert.equal(verifyOrder({ ...order, tile: order.tile + 1 }), false);
  assert.equal(verifyOrder({ ...order, contract: orders.otherContract!.contract }), false);
  assert.equal(verifyOrder({ ...order, nonce: 2n ** 64n }), false);
});

test("the price on the page is the contract's formula", () => {
  const min = 5n * 10n ** 15n;
  for (let i = 0; i < 2_000; i++) {
    const paid = min + BigInt(i) ** 5n * 7_919n;
    const passed = (i * 7_907) % 100_000;
    const start = (paid * 125n) / 100n;
    const want = passed >= 86_400 ? min : start - ((start - min) * BigInt(passed)) / 86_400n;
    assert.equal(priceAt({ coin: 0, takenAt: 1_800_000_000, paid }, 1_800_000_000 + passed), want);
  }
});
