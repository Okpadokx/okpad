import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { getContractAddress } from "viem";
import {
  XBTC_QUOTE_ADDRESS,
  findXbtcSafeLaunchSalt,
  isTokenBelowQuote,
  isXbtcQuote,
  computeDirectLaunchDeploySalt,
  computeLaunchTokenInitCodeHash,
  predictLaunchTokenAddress,
} from "../dist/index.js";

// Live X Layer mainnet DirectLaunchFactory (V1.3) and the CREATE2 vector from vanity.test.mjs.
const factory = "0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529";
const creator = "0x1111111111111111111111111111111111111111";
const below = (a) => BigInt(a.toLowerCase()) < BigInt(XBTC_QUOTE_ADDRESS.toLowerCase());

test("predictLaunchTokenAddress matches the live DirectLaunchFactory CREATE2 vector", () => {
  const salt = "0x000000000000000000000000000000000000000000000000000000000000002a";
  const tokenDeployer = "0x2222222222222222222222222222222222222222";
  const deploySalt = computeDirectLaunchDeploySalt(creator, salt, 6n);
  const initCodeHash = computeLaunchTokenInitCodeHash("TestToken", "TEST", factory);
  const expected = getContractAddress({ opcode: "CREATE2", from: tokenDeployer, salt: deploySalt, bytecodeHash: initCodeHash });
  assert.equal(predictLaunchTokenAddress(factory, creator, "TestToken", "TEST", salt, 6n, tokenDeployer), expected);
  assert.equal(isXbtcQuote(XBTC_QUOTE_ADDRESS.toUpperCase().replace("0X", "0x")), true);
  assert.equal(isXbtcQuote("0xe538905cf8410324e03A5A23C1c177a474D59b2b"), false);
});

test("xBTC salt guard always produces predictedToken < xBTC across 2,000 random launches", () => {
  let unsafeBefore = 0;
  const runs = 2000;
  for (let i = 0; i < runs; i++) {
    const salt = `0x${randomBytes(32).toString("hex")}`;
    const launchNonce = BigInt(i % 97);
    const name = `Token ${i}`;
    const symbol = `T${i}`;
    const raw = predictLaunchTokenAddress(factory, creator, name, symbol, salt, launchNonce);
    if (!below(raw)) unsafeBefore += 1;

    const result = findXbtcSafeLaunchSalt({
      factory,
      creator,
      name,
      symbol,
      launchNonce,
      salt,
      quote: XBTC_QUOTE_ADDRESS,
    });
    assert.equal(result.guarded, true);
    assert.equal(below(result.predictedToken), true, `run ${i}: ${result.predictedToken} is not below xBTC`);
    assert.equal(isTokenBelowQuote(result.predictedToken), true);
    assert.equal(
      predictLaunchTokenAddress(factory, creator, name, symbol, result.salt, launchNonce),
      result.predictedToken,
    );
    if (below(raw)) {
      assert.equal(result.salt, salt, "already-safe salts must be kept");
      assert.equal(result.changed, false);
    } else {
      assert.equal(result.changed, true);
      assert.ok(result.attempts > 1);
    }
  }
  // Sanity: the unguarded baseline really does hit the failing ordering.
  assert.ok(unsafeBefore > runs * 0.2 && unsafeBefore < runs * 0.36, `unsafe baseline ${unsafeBefore}/${runs}`);
});

test("xBTC salt guard leaves non-xBTC quotes unchanged", () => {
  const wokb = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
  for (let i = 0; i < 200; i++) {
    const salt = `0x${randomBytes(32).toString("hex")}`;
    const result = findXbtcSafeLaunchSalt({ factory, creator, name: "Any", symbol: "ANY", launchNonce: 3n, salt, quote: wokb });
    assert.equal(result.salt, salt);
    assert.equal(result.guarded, false);
    assert.equal(result.changed, false);
  }
});

test("xBTC salt guard rejects malformed input", () => {
  assert.throws(() =>
    findXbtcSafeLaunchSalt({ factory, creator, name: "A", symbol: "A", launchNonce: 0n, salt: "0x1234", quote: XBTC_QUOTE_ADDRESS }),
  );
});

