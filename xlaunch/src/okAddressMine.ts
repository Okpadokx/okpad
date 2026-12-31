/**
 * Finds a creator salt whose predicted token address ends in checksummed 0C0C.
 * Runs in a worker so the launch page stays responsive.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { getAddress, type Address, type Hex } from "viem";
import { isTokenBelowQuote, isXbtcQuote, XBTC_QUOTE_ADDRESS } from "./vanity.js";
import { hasOkAddressEnding, predictTokenFromInputs, type PredictInputs } from "./okAddress.js";

export const OK_ADDRESS_MINE_TIMEOUT_MS = 8_000;
export const OK_ADDRESS_MINE_MAX_ITERATIONS = 2_000_000;

export type MineOkAddressOptions = {
  creator: Address;
  name: string;
  symbol: string;
  inputs: PredictInputs;
  quote?: Address | string | null;
  timeoutMs?: number;
  maxIterations?: number;
  startSalt?: Uint8Array;
  now?: () => number;
  onProgress?: (iterations: number) => void;
};

export type MineOkAddressResult = {
  found: boolean;
  salt: Hex | null;
  address: Address | null;
  iterations: number;
  elapsedMs: number;
};

const HEX = "0123456789abcdef";

function hexToBytes(value: string): Uint8Array {
  const hex = value.startsWith("0x") ? value.slice(2) : value;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): Hex {
  let out = "0x";
  for (let i = 0; i < bytes.length; i++) out += HEX[bytes[i]! >> 4]! + HEX[bytes[i]! & 15]!;
  return out as Hex;
}

function randomSaltBytes(): Uint8Array {
  const salt = new Uint8Array(32);
  crypto.getRandomValues(salt);
  return salt;
}

function incrementSalt(salt: Uint8Array): void {
  for (let i = 31; i >= 0; i--) {
    salt[i] = (salt[i]! + 1) & 255;
    if (salt[i] !== 0) return;
  }
}

function checksumEndsWithOk(addressBytes: Uint8Array): boolean {
  const lower = new Uint8Array(40);
  for (let i = 0; i < 20; i++) {
    const b = addressBytes[i]!;
    lower[i * 2] = HEX.charCodeAt(b >> 4);
    lower[i * 2 + 1] = HEX.charCodeAt(b & 15);
  }
  const hash = keccak_256(lower);
  const nibble = (pos: number) => {
    const byte = hash[pos >> 1]!;
    return (pos & 1) === 0 ? byte >> 4 : byte & 15;
  };
  // Last four checksum chars must be 0C0C: digits stay, both C letters need an upper-case nibble.
  return nibble(37) >= 8 && nibble(39) >= 8;
}

function addressFromCreate2(digest: Uint8Array): Uint8Array {
  return digest.subarray(12);
}

/**
 * Mines a salt for the given creator, name, symbol and predict inputs.
 * When the quote is xBTC, the address must also sort below xBTC.
 */
export function mineOkAddress(options: MineOkAddressOptions): MineOkAddressResult {
  const timeoutMs = options.timeoutMs ?? OK_ADDRESS_MINE_TIMEOUT_MS;
  const maxIterations = options.maxIterations ?? OK_ADDRESS_MINE_MAX_ITERATIONS;
  const now = options.now ?? (() => Date.now());
  const started = now();
  const creator = hexToBytes(options.creator);
  const deployer = hexToBytes(options.inputs.deployer);
  const initCodeHash = hexToBytes(options.inputs.initCodeHash);
  const nonce = options.inputs.nonce;
  const needXbtc = isXbtcQuote(options.quote ?? null);

  const encodeBuf = new Uint8Array(96);
  encodeBuf.set(creator, 12);
  // nonce as 32-byte big-endian uint256
  let n = nonce;
  for (let i = 31; i >= 0; i--) {
    encodeBuf[64 + i] = Number(n & 0xffn);
    n >>= 8n;
  }

  const createBuf = new Uint8Array(85);
  createBuf[0] = 0xff;
  createBuf.set(deployer, 1);
  createBuf.set(initCodeHash, 53);

  const salt = options.startSalt ? Uint8Array.from(options.startSalt) : randomSaltBytes();
  let iterations = 0;

  while (iterations < maxIterations) {
    if (iterations > 0 && iterations % 2048 === 0) {
      options.onProgress?.(iterations);
      if (now() - started >= timeoutMs) break;
    }
    encodeBuf.set(salt, 32);
    const deploySalt = keccak_256(encodeBuf);
    createBuf.set(deploySalt, 21);
    const digest = keccak_256(createBuf);
    iterations += 1;

    if (digest[30] === 0x0c && digest[31] === 0x0c && checksumEndsWithOk(addressFromCreate2(digest))) {
      const saltHex = bytesToHex(salt);
      const address = predictTokenFromInputs(options.creator, saltHex, options.inputs);
      if (!hasOkAddressEnding(address)) {
        incrementSalt(salt);
        continue;
      }
      if (needXbtc && !isTokenBelowQuote(address, XBTC_QUOTE_ADDRESS)) {
        incrementSalt(salt);
        continue;
      }
      return {
        found: true,
        salt: saltHex,
        address: getAddress(address),
        iterations,
        elapsedMs: now() - started,
      };
    }
    incrementSalt(salt);
  }

  return {
    found: false,
    salt: null,
    address: null,
    iterations,
    elapsedMs: now() - started,
  };
}

export function randomLaunchSalt(): Hex {
  return bytesToHex(randomSaltBytes());
}
