import test from "node:test";
import assert from "node:assert/strict";
import { forgetPendingTrade, readWalletPendingTrade, rememberPendingTrade, type PendingTrade } from "../pendingTrade.ts";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}
const hash = (digit: string) => ("0x" + digit.repeat(64)) as `0x${string}`;
const trade: PendingTrade = {
  hash: hash("a"), account: "0xAb", token: "0x12", chainKey: "mainnet",
  side: "buy", paid: "1 OKB", native: true, sentAt: 1,
};

test("broadcasts remain pending across time, token navigation, and case changes", () => {
  const storage = memoryStorage();
  rememberPendingTrade(trade, storage);
  assert.deepEqual(readWalletPendingTrade("0xab", "mainnet", storage), trade);
  // There is no time-based expiry for an unresolved broadcast.
  assert.equal(readWalletPendingTrade("0xAB", "mainnet", storage)?.hash, trade.hash);
  assert.equal(readWalletPendingTrade("0xcd", "mainnet", storage), null);
  assert.equal(readWalletPendingTrade("0xab", "testnet", storage), null);
});

test("only the resolved hash is removed, even with multiple broadcasts", () => {
  const storage = memoryStorage();
  const second = { ...trade, hash: hash("b"), token: "0x34", sentAt: 2 };
  rememberPendingTrade(trade, storage);
  rememberPendingTrade(second, storage);
  rememberPendingTrade(second, storage);
  forgetPendingTrade(trade.hash, "0xCD", "mainnet", storage);
  forgetPendingTrade(trade.hash, trade.account, "testnet", storage);
  assert.equal(readWalletPendingTrade(trade.account, "mainnet", storage)?.hash, trade.hash);
  forgetPendingTrade(trade.hash, trade.account, "mainnet", storage);
  assert.equal(readWalletPendingTrade(trade.account, "mainnet", storage)?.hash, second.hash);
  forgetPendingTrade(second.hash, trade.account, "mainnet", storage);
  assert.equal(readWalletPendingTrade(trade.account, "mainnet", storage), null);
});

test("legacy records are recovered and cleared on their original network", () => {
  const storage = memoryStorage();
  const { chainKey: _chainKey, ...legacy } = trade;
  storage.setItem("okpad.trade.pending.v1", JSON.stringify(legacy));
  assert.equal(readWalletPendingTrade(trade.account, "mainnet", storage)?.hash, trade.hash);
  assert.equal(readWalletPendingTrade(trade.account, "testnet", storage), null);
  forgetPendingTrade(trade.hash, trade.account, "mainnet", storage);
  assert.equal(storage.getItem("okpad.trade.pending.v1"), null);
  assert.equal(readWalletPendingTrade(trade.account, "mainnet", storage), null);
});

test("malformed storage does not create a pending trade", () => {
  const storage = memoryStorage();
  storage.setItem("okpad.trade.pending.v1", "{");
  assert.equal(readWalletPendingTrade(trade.account, "mainnet", storage), null);
});

test("malformed legacy storage does not hide a valid scoped broadcast", () => {
  const storage = memoryStorage();
  storage.setItem("okpad.trade.pending.v1", "{");
  rememberPendingTrade(trade, storage);
  assert.equal(readWalletPendingTrade(trade.account, "mainnet", storage)?.hash, trade.hash);
  forgetPendingTrade(trade.hash, trade.account, "mainnet", storage);
  assert.equal(readWalletPendingTrade(trade.account, "mainnet", storage), null);
});
