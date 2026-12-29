import test from "node:test";
import assert from "node:assert/strict";
import { getContractAddress, keccak256 } from "viem";
import {
  MAX_VANITY_HEX_LENGTH,
  computeCreate2Address,
  computeDirectLaunchDeploySalt,
  computeLaunchTokenInitCodeHash,
  mineVanitySalt,
  normalizeVanityHex,
} from "../dist/index.js";

test("computeCreate2Address matches official EIP-1014 spec vectors and live DirectLaunchFactory", () => {
  // Official EIP-1014 vector 1
  const v1 = computeCreate2Address(
    "0x0000000000000000000000000000000000000000",
    "0x0000000000000000000000000000000000000000000000000000000000000000",
    keccak256("0x00"),
  );
  assert.equal(v1, "0x4D1A2e2bB4F88F0250f26Ffff098B0b30B26BF38");

  // Official EIP-1014 vector 2
  const v2 = computeCreate2Address(
    "0xdeadbeef00000000000000000000000000000000",
    "0x0000000000000000000000000000000000000000000000000000000000000000",
    keccak256("0x00"),
  );
  assert.equal(v2, "0xB928f69Bb1D91Cd65274e3c79d8986362984fDA3");

  // Cross-check against viem's CREATE2 implementation with LaunchpadTokenDeployer + new LaunchpadToken bytecode
  const factory = "0xB168b75fb978f0133A414F75a351142eF78Af874";
  const tokenDeployer = "0x2222222222222222222222222222222222222222";
  const creator = "0x1111111111111111111111111111111111111111";
  const userSalt = "0x000000000000000000000000000000000000000000000000000000000000002a";
  const deploySalt = computeDirectLaunchDeploySalt(creator, userSalt, 6n);
  const initCodeHash = computeLaunchTokenInitCodeHash("TestToken", "TEST", factory);
  const predicted = computeCreate2Address(tokenDeployer, deploySalt, initCodeHash);
  assert.equal(
    predicted,
    getContractAddress({
      opcode: "CREATE2",
      from: tokenDeployer,
      salt: deploySalt,
      bytecodeHash: initCodeHash,
    }),
  );
});

test("mineVanitySalt finds a 2-hex suffix and verifies predicted address", () => {
  const deployer = "0xB168b75fb978f0133A414F75a351142eF78Af874";
  const initCodeHash = keccak256("0xdeadbeef");
  const result = mineVanitySalt({
    deployer,
    initCodeHash,
    suffix: "ab",
    maxIterations: 50_000,
  });

  assert.equal(result.found, true);
  assert.ok(result.salt);
  assert.ok(result.address);
  assert.ok(result.iterations > 0);
  assert.equal(result.address.toLowerCase().endsWith("ab"), true);
  assert.equal(computeCreate2Address(deployer, result.salt, initCodeHash), result.address);
});

test("mineVanitySalt finds a 3-hex suffix quickly and supports prefix + suffix", () => {
  const deployer = "0xB168b75fb978f0133A414F75a351142eF78Af874";
  const initCodeHash = keccak256("0x12345678");
  const result = mineVanitySalt({
    deployer,
    initCodeHash,
    suffix: "cad",
    maxIterations: 100_000,
  });

  assert.equal(result.found, true);
  assert.ok(result.salt);
  assert.ok(result.address);
  assert.equal(result.address.toLowerCase().endsWith("cad"), true);
  assert.equal(computeCreate2Address(deployer, result.salt, initCodeHash), result.address);

  const both = mineVanitySalt({
    deployer,
    initCodeHash,
    prefix: "0",
    suffix: "f",
    maxIterations: 50_000,
  });
  assert.equal(both.found, true);
  assert.ok(both.address);
  assert.equal(both.address.slice(2).toLowerCase().startsWith("0"), true);
  assert.equal(both.address.toLowerCase().endsWith("f"), true);
});

test("mineVanitySalt supports case-sensitive EIP-55 checksum matching", () => {
  const deployer = "0xB168b75fb978f0133A414F75a351142eF78Af874";
  const initCodeHash = keccak256("0xabcdef");
  const result = mineVanitySalt({
    deployer,
    initCodeHash,
    suffix: "Ab",
    caseSensitive: true,
    maxIterations: 50_000,
  });

  assert.equal(result.found, true);
  assert.ok(result.address);
  assert.equal(result.address.endsWith("Ab"), true);
});

test("mineVanitySalt supports DirectLaunchFactory transformSalt derivation", () => {
  const factory = "0xB168b75fb978f0133A414F75a351142eF78Af874";
  const creator = "0x1111111111111111111111111111111111111111";
  const launchNonce = 6n;
  const initCodeHash = computeLaunchTokenInitCodeHash("TestToken", "TEST", factory);

  const result = mineVanitySalt({
    deployer: factory,
    initCodeHash,
    suffix: "00",
    maxIterations: 50_000,
    transformSalt: (s) => computeDirectLaunchDeploySalt(creator, s, launchNonce),
  });

  assert.equal(result.found, true);
  assert.ok(result.salt);
  assert.ok(result.address);
  assert.equal(result.address.toLowerCase().endsWith("00"), true);
  const deploySalt = computeDirectLaunchDeploySalt(creator, result.salt, launchNonce);
  assert.equal(computeCreate2Address(factory, deploySalt, initCodeHash), result.address);
});

test("vanity validation rejects non-hex, oversized (>6 chars), empty, and invalid inputs", () => {
  const deployer = "0xB168b75fb978f0133A414F75a351142eF78Af874";
  const initCodeHash = keccak256("0xdeadbeef");

  assert.throws(() => normalizeVanityHex("zzzz", "suffix"), /hexadecimal/i);
  assert.throws(() => normalizeVanityHex("1234567", "suffix"), new RegExp(`maximum ${MAX_VANITY_HEX_LENGTH}`, "i"));

  assert.throws(
    () => mineVanitySalt({ deployer, initCodeHash, suffix: "not-hex" }),
    /hexadecimal/i,
  );
  assert.throws(
    () => mineVanitySalt({ deployer, initCodeHash, suffix: "abcdef0" }),
    /maximum 6/i,
  );
  assert.throws(
    () => mineVanitySalt({ deployer, initCodeHash, prefix: "abcd", suffix: "ef0" }),
    /combined prefix and suffix/i,
  );
  assert.throws(
    () => mineVanitySalt({ deployer, initCodeHash }),
    /at least one/i,
  );
  assert.throws(
    () => computeCreate2Address("0xinvalid", "0x" + "00".repeat(32), initCodeHash),
    /Invalid deployer/i,
  );
  assert.throws(
    () => computeCreate2Address(deployer, "0x1234", initCodeHash),
    /Invalid salt/i,
  );
});

