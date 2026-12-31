/** Private windows and strict settings make every localStorage call throw. The site must still work there. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const blocked = () => {
  throw new DOMException("The operation is insecure.", "SecurityError");
};
(globalThis as Record<string, unknown>).window = { localStorage: { getItem: blocked, setItem: blocked, removeItem: blocked } };
const watchlist = await import("../watchlist.ts");
const wallet = await import("../wallet.ts");

test("the watchlist star works until the page closes", () => {
  assert.deepEqual(watchlist.toggleWatchlist("0xAA"), ["0xaa"]);
  assert.deepEqual(watchlist.toggleWatchlist("0xBB"), ["0xaa", "0xbb"]);
  assert.deepEqual(watchlist.toggleWatchlist("0xAA"), ["0xbb"]);
  assert.deepEqual(watchlist.readWatchlist(), ["0xbb"]);
});

test("connecting and disconnecting a wallet work", () => {
  assert.equal(wallet.wasExplicitlyDisconnected(), false);
  wallet.markWalletDisconnected();
  assert.equal(wallet.wasExplicitlyDisconnected(), true);
  wallet.clearWalletDisconnected();
  assert.equal(wallet.wasExplicitlyDisconnected(), false);
  wallet.rememberWalletProvider("io.metamask");
  assert.equal(wallet.rememberedWalletProvider(), "io.metamask");
});
