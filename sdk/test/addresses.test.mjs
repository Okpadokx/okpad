import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  XLAYER_MAINNET_ADDRESSES,
  XLAYER_MAINNET_CHAIN_ID,
  ZERO_ADDRESS,
  explorerAddressUrl,
} from "../dist/index.js";

test("mainnet address book matches the deployment manifest", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, "../../deployments/xlayer-196.json"), "utf8"),
  );
  assert.equal(XLAYER_MAINNET_CHAIN_ID, 196);
  assert.equal(manifest.chainId, 196);
  assert.equal(XLAYER_MAINNET_ADDRESSES.deployBlock, 79_733_501n);
  assert.equal(
    XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory.toLowerCase(),
    manifest.contracts.DirectLaunchFactory.toLowerCase(),
  );
  assert.equal(XLAYER_MAINNET_ADDRESSES.FeeRouter.toLowerCase(), manifest.contracts.FeeRouter.toLowerCase());
  assert.equal(XLAYER_MAINNET_ADDRESSES.LpLocker.toLowerCase(), manifest.contracts.LpLocker.toLowerCase());
  assert.equal(XLAYER_MAINNET_ADDRESSES.TaxRouter.toLowerCase(), manifest.contracts.TaxRouter.toLowerCase());
  assert.equal(
    XLAYER_MAINNET_ADDRESSES.PLATFORM_TREASURY.toLowerCase(),
    manifest.platformTreasury.toLowerCase(),
  );
  assert.equal(XLAYER_MAINNET_ADDRESSES.mainToken, null);
  assert.equal(manifest.mainToken.toLowerCase(), ZERO_ADDRESS);
});

test("explorer links point at the X Layer explorer", () => {
  const url = explorerAddressUrl(XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory);
  assert.equal(
    url,
    "https://www.okx.com/web3/explorer/xlayer/address/0x6312F9f362d13fc18b1CD38ADECf451175b55b74",
  );
});
