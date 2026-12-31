/** Questions for the ML-DSA-65 verifier precompile with the answers BurnMapCommand needs. From the signed test orders, so no library is needed. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const VERIFIER = "0x786c617965720000000000000000000000000100";
export const YES = "0x" + "1".padStart(64, "0");
export const NO = "0x" + "0".repeat(64);
const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../contracts/test/fixtures/burn-map/orders.json");
export const { keyA, keyB, orders } = JSON.parse(fs.readFileSync(file, "utf8"));

const bare = (h) => h.slice(2);
const input = (key, signature, message) => "0x" + bare(key) + bare(signature) + bare(message);
const flip = (h, byte) => {
  const at = 2 + byte * 2;
  return h.slice(0, at) + (parseInt(h.slice(at, at + 2), 16) ^ 1).toString(16).padStart(2, "0") + h.slice(at + 2);
};
const { first, firstSignedAgain, signedByOther, withContext } = orders;

/** [name, input, answer] */
export const verifierCases = [
  ["valid signature", input(keyA, first.signature, first.digest), YES],
  ["second valid signature of the same message", input(keyA, firstSignedAgain.signature, first.digest), YES],
  ["valid signature of another key", input(keyB, signedByOther.signature, first.digest), YES],
  ["wrong key", input(keyB, first.signature, first.digest), NO],
  ["changed message", input(keyA, first.signature, flip(first.digest, 31)), NO],
  ["changed signature, first byte", input(keyA, flip(first.signature, 0), first.digest), NO],
  ["changed signature, last byte", input(keyA, flip(first.signature, 3308), first.digest), NO],
  ["changed key", input(flip(keyA, 1951), first.signature, first.digest), NO],
  ["signature made with a context string", input(keyA, withContext.signature, withContext.digest), NO],
  ["message before the signature", "0x" + bare(keyA) + bare(first.digest) + bare(first.signature), NO],
];
