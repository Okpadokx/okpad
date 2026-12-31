/**
 * Commander keys for war chests: ML-DSA-65 (FIPS 204), made and used in this browser only. A key is saved as
 * its 32-byte seed, which is short enough to keep like a password. Nothing in this file talks to a network,
 * and nothing is stored unless rememberKey is called for a person who ticked that box.
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa";
import { bytesToHex, hexToBytes, keccak256, type Address, type Hex } from "viem";
import { orderHash, type Order, type SignedOrder } from "./chestOrder.ts";

export type CommanderKey = { code: string; publicKey: Hex; keyHash: Hex };

const PREFIX = "okpad-commander-";
const STORE = "okpad.commander.v1.";
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function fromSeed(seed: Uint8Array): { key: CommanderKey; secretKey: Uint8Array } {
  const pair = ml_dsa65.keygen(seed);
  const publicKey = bytesToHex(pair.publicKey);
  return { key: { code: PREFIX + bytesToHex(seed).slice(2), publicKey, keyHash: keccak256(publicKey) }, secretKey: pair.secretKey };
}

export function createKey(): CommanderKey {
  return fromSeed(crypto.getRandomValues(new Uint8Array(32))).key;
}

/** Reads a code, or a downloaded key file with the code somewhere in it. */
export function readKey(raw: string): CommanderKey | null {
  const found = /okpad-commander-([0-9a-f]{64})(?![0-9a-f])/i.exec(raw);
  return found ? fromSeed(hexToBytes(`0x${found[1]!.toLowerCase()}`)).key : null;
}

export function signOrder(code: string, contract: Address, order: Order): SignedOrder {
  const seed = readKey(code);
  if (!seed) throw new Error("This is not a commander key.");
  const { key, secretKey } = fromSeed(hexToBytes(`0x${seed.code.slice(PREFIX.length)}`));
  try {
    const signature = bytesToHex(ml_dsa65.sign(secretKey, hexToBytes(orderHash(contract, order))));
    return { ...order, contract, publicKey: key.publicKey, signature };
  } finally {
    secretKey.fill(0);
  }
}

/** The same check X Layer makes, so a broken order is found before anyone pays for sending it. */
export function verifyOrder(order: SignedOrder): boolean {
  try {
    return ml_dsa65.verify(hexToBytes(order.publicKey), hexToBytes(orderHash(order.contract, order)), hexToBytes(order.signature));
  } catch {
    return false;
  }
}

export function keyFile(key: CommanderKey, about: string): string {
  return [
    "OKPad Burn Map commander key",
    about,
    "",
    key.code,
    "",
    "Whoever has this code can spend the war chest's OKB on tiles for its coin, one order at a time up to the limit per order.",
    "Someone who holds the coin can sell into those purchases and profit. If this code may be lost or stolen, withdraw or change the commander at once.",
    "OKPad has no copy. If it is lost, the wallet that opened the chest can set a new key or withdraw.",
    "",
    "Public key, safe to share:",
    key.publicKey,
    "",
  ].join("\n");
}

function store(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Only called when the person asked for it. */
export function rememberKey(key: CommanderKey, storage = store()): boolean {
  try {
    storage?.setItem(STORE + key.keyHash, key.code);
    return storage?.getItem(STORE + key.keyHash) === key.code;
  } catch {
    return false;
  }
}

export function rememberedKey(keyHash: string, storage = store()): CommanderKey | null {
  try {
    const key = readKey(storage?.getItem(STORE + keyHash.toLowerCase()) ?? "");
    return key?.keyHash === keyHash.toLowerCase() ? key : null;
  } catch {
    return null;
  }
}

export function forgetKey(keyHash: string, storage = store()): void {
  try {
    storage?.removeItem(STORE + keyHash.toLowerCase());
  } catch {
    /* Nothing was stored. */
  }
}
