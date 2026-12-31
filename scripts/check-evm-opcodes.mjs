#!/usr/bin/env node
/**
 * CI Guard: X Layer Mainnet (196) EVM Hardfork & Opcode Compatibility Check.
 *
 * Ensures:
 *  1. contracts/foundry.toml explicitly sets evm_version = "cancun" and hardfork = "cancun"
 *     (never unset, never osaka/prague/fusaka).
 *  2. Every compiled V1 contract artifact was compiled for evmVersion === "cancun".
 *  3. Every compiled V1 contract runtime bytecode <= 24,576 B (EIP-170) and initcode <= 49,152 B (EIP-3860).
 *  4. Every executable instruction in both creation and runtime bytecode of all V1 contracts
 *     uses only X Layer 196-supported Cancun opcodes (specifically blocking Osaka CLZ 0x1e, etc.).
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const FOUNDRY_TOML = resolve(REPO_ROOT, "contracts/foundry.toml");
const OUT_DIR = resolve(REPO_ROOT, "contracts/out");

const EXPECTED_EVM = "cancun";
const EIP170_MAX = 24_576;
const EIP3860_MAX = 49_152;

const V1_CONTRACTS = [
  "FeeRouter.sol/FeeRouter.json",
  "LpLocker.sol/LpLocker.json",
  "DirectLaunchFactory.sol/DirectLaunchFactory.json",
  "LaunchpadTokenDeployer.sol/LaunchpadTokenDeployer.json",
  "TaxRouter.sol/TaxRouter.json",
  "HolderDividendFactory.sol/HolderDividendFactory.json",
  "HolderDividendPool.sol/HolderDividendPool.json",
  "LaunchpadToken.sol/LaunchpadToken.json",
  "ReferralVault.sol/ReferralVault.json",
  "BurnMap.sol/BurnMap.json",
  "BurnMapCommand.sol/BurnMapCommand.json",
];

// Complete X Layer 196 Cancun opcode allowlist (explicitly excludes Osaka CLZ 0x1e and all undefined opcodes).
const CANCUN_OPCODES = new Set([
  0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b,
  0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d,
  0x20,
  0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f,
  0x40, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a,
  0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f,
  ...Array.from({ length: 32 }, (_, i) => 0x60 + i), // PUSH1..PUSH32
  ...Array.from({ length: 16 }, (_, i) => 0x80 + i), // DUP1..DUP16
  ...Array.from({ length: 16 }, (_, i) => 0x90 + i), // SWAP1..SWAP16
  0xa0, 0xa1, 0xa2, 0xa3, 0xa4,
  0xf0, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xfa, 0xfd, 0xfe, 0xff,
]);

const NAMED_DISALLOWED = {
  0x1e: "CLZ (Osaka / EIP-7939 — rejected on X Layer 196 with EVM error: NotActivated)",
};

const errors = [];

// 1. Verify contracts/foundry.toml
const toml = readFileSync(FOUNDRY_TOML, "utf8");
const evmMatch = toml.match(/^\s*evm_version\s*=\s*"([^"]+)"/m);
const hardforkMatch = toml.match(/^\s*hardfork\s*=\s*"([^"]+)"/m);

if (!evmMatch) {
  errors.push(`foundry.toml: evm_version is unset (must be "${EXPECTED_EVM}")`);
} else if (evmMatch[1].toLowerCase() !== EXPECTED_EVM) {
  errors.push(`foundry.toml: evm_version="${evmMatch[1]}" (must be "${EXPECTED_EVM}")`);
}

if (!hardforkMatch) {
  errors.push(`foundry.toml: hardfork is unset (must be "${EXPECTED_EVM}" so fork/unit tests match X Layer 196)`);
} else if (hardforkMatch[1].toLowerCase() !== EXPECTED_EVM) {
  errors.push(`foundry.toml: hardfork="${hardforkMatch[1]}" (must be "${EXPECTED_EVM}")`);
}

/**
 * Scan executable instructions of a bytecode object using solc's sourceMap instruction count
 * so trailing CBOR metadata / auxdata / embedded sub-contract data sections are not misread.
 */
function scanExecutableOpcodes(bcObj, label) {
  const hex = (bcObj?.object || "").replace(/^0x/, "");
  const raw = Buffer.from(hex, "hex");
  const sourceMap = bcObj?.sourceMap || "";
  const instrLimit = sourceMap ? sourceMap.split(";").length : raw.length;

  const disallowed = new Map();
  let instrCount = 0;
  for (let i = 0; i < raw.length && instrCount < instrLimit; i++, instrCount++) {
    const op = raw[i];
    if (!CANCUN_OPCODES.has(op)) {
      disallowed.set(op, (disallowed.get(op) || 0) + 1);
    }
    if (op >= 0x60 && op <= 0x7f) {
      i += op - 0x5f;
    }
  }
  if (disallowed.size > 0) {
    for (const [op, count] of disallowed.entries()) {
      const hexOp = "0x" + op.toString(16).padStart(2, "0");
      const detail = NAMED_DISALLOWED[op] || "unsupported/undefined opcode";
      errors.push(`${label}: contains disallowed opcode ${hexOp} x${count} (${detail})`);
    }
  }
  return { rawBytes: raw.length, instrCount };
}

// 2. Verify all V1 compiled artifacts
for (const rel of V1_CONTRACTS) {
  const fullPath = resolve(OUT_DIR, rel);
  const name = rel.split("/")[0].replace(".sol", "");
  if (!existsSync(fullPath)) {
    errors.push(`${name}: compiled artifact missing at ${rel} (run forge build first)`);
    continue;
  }
  const art = JSON.parse(readFileSync(fullPath, "utf8"));
  const metaEvm = art?.metadata?.settings?.evmVersion;
  if (metaEvm !== EXPECTED_EVM) {
    errors.push(`${name}: metadata.settings.evmVersion="${metaEvm}" (expected "${EXPECTED_EVM}")`);
  }

  const dep = scanExecutableOpcodes(art.deployedBytecode, `${name} (deployedBytecode)`);
  const init = scanExecutableOpcodes(art.bytecode, `${name} (bytecode)`);

  if (dep.rawBytes > EIP170_MAX) {
    errors.push(`${name}: runtime bytecode ${dep.rawBytes} B exceeds EIP-170 limit (${EIP170_MAX} B)`);
  }
  if (init.rawBytes > EIP3860_MAX) {
    errors.push(`${name}: creation bytecode ${init.rawBytes} B exceeds EIP-3860 limit (${EIP3860_MAX} B)`);
  }

  console.log(
    `OK  ${name.padEnd(22)} evm=${metaEvm}  runtime=${String(dep.rawBytes).padStart(5)}B (margin ${String(EIP170_MAX - dep.rawBytes).padStart(5)}B)  init=${String(init.rawBytes).padStart(5)}B  ops(dep=${dep.instrCount},init=${init.instrCount})`
  );
}

if (errors.length > 0) {
  console.error("\nFAILED X Layer 196 EVM opcode / hardfork guard:");
  for (const e of errors) console.error("  -", e);
  process.exit(1);
}

console.log(`\nPASS: All ${V1_CONTRACTS.length} V1 contracts target ${EXPECTED_EVM}, fit EIP-170/3860, and use only X Layer 196-supported opcodes.`);
