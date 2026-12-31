import assert from "node:assert/strict";
import test from "node:test";
import { pairAddressSearchEnabled, pairAddressSearchStatus, pairGroups } from "../pairs.ts";
import { QUOTE_ASSETS } from "../quotes.ts";

const okb = QUOTE_ASSETS.find((asset) => asset.id === "OKB")!;

test("pasted addresses find only visible listed pairs", () => {
  const query = "  " + okb.address.toUpperCase() + "  ";
  const visible = pairGroups(query).flatMap((group) => group.items);
  assert.equal(pairAddressSearchStatus(query, visible), "listed");
  assert.equal(pairAddressSearchStatus(query, []), "unavailable");
  assert.equal(pairAddressSearchStatus("0x" + "f".repeat(40), visible), "unavailable");
});

test("incomplete or malformed addresses cannot be treated as a listed pair", () => {
  for (const query of ["0x", "0x1234", "0x" + "z".repeat(40), "0x" + "1".repeat(41)]) {
    assert.equal(pairAddressSearchStatus(query, [okb]), "invalid");
  }
  assert.equal(pairAddressSearchStatus("Nvidia", [okb]), null);
  assert.equal(pairAddressSearchStatus("", [okb]), null);
});

test("an address omitted by the pair availability check remains unavailable", () => {
  const query = okb.address;
  assert.equal(pairAddressSearchStatus(query, []), "unavailable");
  assert.equal(pairAddressSearchStatus(query, [{ address: okb.address }]), "listed");
});

test("address-specific picker guidance requires explicit enablement", () => {
  for (const value of [undefined, "", "false", "TRUE", "1"]) {
    assert.equal(pairAddressSearchEnabled(value), false);
  }
  assert.equal(pairAddressSearchEnabled("true"), true);
});

test("disabled address search keeps name and ticker search available", () => {
  assert.deepEqual(pairGroups(okb.address, new Set(), false), []);
  assert.ok(pairGroups("OKB", new Set(), false).flatMap((group) => group.items).some((asset) => asset.id === okb.id));
  assert.ok(pairGroups(okb.address, new Set(), true).flatMap((group) => group.items).some((asset) => asset.id === okb.id));
});
