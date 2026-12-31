import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { QUOTE_ASSETS, isAllowedQuote, quoteBySymbol } from "../dist/index.js";

test("QUOTE_ASSETS lists the 29 configured mainnet quotes", () => {
  const fixed = QUOTE_ASSETS.filter((q) => q.kind !== "coin");
  assert.equal(fixed.length, 29);
  const symbols = fixed.map((q) => q.symbol);
  assert.deepEqual(symbols, [
    "OKB",
    "USDC",
    "wNVDAx",
    "wTSLAx",
    "wSPCXx",
    "wAAPLx",
    "wSPYx",
    "wMSTRx",
    "wMETAx",
    "wGOOGLx",
    "wMSFTx",
    "wCRCLx",
    "USDG",
    "USDT0",
    "xBTC",
    "xETH",
    "xSOL",
    "wQQQx",
    "wPOPMTx",
    "wXIAOx",
    "wGMEx",
    "wTCENTx",
    "wBRK.Bx",
    "wKOx",
    "wANTx",
    "wMCDx",
    "wMEITx",
    "wTTWOx",
    "wBABAx",
  ]);
  assert.equal(quoteBySymbol("usdc")?.decimals, 6);
  assert.equal(isAllowedQuote(QUOTE_ASSETS[0].address), true);
  assert.equal(isAllowedQuote("0x0000000000000000000000000000000000000001"), false);
});

test("SDK quote addresses and presets match deployments/xlayer-196-quotes.json", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, "../../deployments/xlayer-196-quotes.json"), "utf8"),
  );
  assert.equal(manifest.totalQuotes, 29);
  for (const row of manifest.quotes) {
    const sdk = quoteBySymbol(row.symbol);
    assert.ok(sdk, row.symbol);
    assert.equal(sdk.address.toLowerCase(), row.address.toLowerCase());
    assert.equal(sdk.decimals, row.decimals);
    assert.deepEqual(
      sdk.presets.map((p) => p.amount.toString()),
      row.presetsWei,
    );
  }
});
