/** War chest orders: what is signed, how an order travels as text, and when it can run. No network and no secret keys in here. */
import { bytesToHex, concatHex, encodeAbiParameters, formatUnits, getAddress, hexToBigInt, hexToBytes, keccak256, numberToHex, size, stringToHex, type Address, type Hex } from "viem";
import { MAP_TILES, tileName } from "./burnMap.ts";
import { PUBLIC_KEY_BYTES, SIGNATURE_BYTES, type ChestRow } from "./warChest.ts";

const CHAIN_ID = 196n;
const ORDER_DOMAIN = keccak256(stringToHex("OKPad Burn Map order v1"));

export type Order = { chest: bigint; tile: number; spend: bigint; minCoinsOut: bigint; nonce: bigint; deadline: bigint };
export type SignedOrder = Order & { contract: Address; publicKey: Hex; signature: Hex };

/** The 32 bytes a commander signs. The same as orderHash in the contract. */
export function orderHash(contract: Address, order: Order): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "uint16" }, { type: "uint256" }, { type: "uint256" }, { type: "uint64" }, { type: "uint256" }],
      [ORDER_DOMAIN, CHAIN_ID, contract, order.chest, order.tile, order.spend, order.minCoinsOut, order.nonce, order.deadline],
    ),
  );
}

/**
 * A signed order as one word, short enough for a link: "okpad-order-1." and then, in base64url, the contract, chest,
 * tile, spend, fewest coins, nonce, deadline, public key and signature at fixed widths. It holds no secret.
 */
const ORDER_PREFIX = "okpad-order-1.";
const NUMBER_FIELDS = [["chest", 8], ["tile", 2], ["spend", 16], ["minCoinsOut", 32], ["nonce", 8], ["deadline", 8]] as const;
const ORDER_BYTES = 20 + NUMBER_FIELDS.reduce((sum, [, width]) => sum + width, 0) + PUBLIC_KEY_BYTES + SIGNATURE_BYTES;
const ORDER_CHARS = Math.ceil((ORDER_BYTES * 4) / 3);

export function orderToText(order: SignedOrder): string {
  const packed = concatHex([order.contract, ...NUMBER_FIELDS.map(([name, width]) => numberToHex(order[name], { size: width })), order.publicKey, order.signature]);
  const binary = Array.from(hexToBytes(packed), (byte) => String.fromCharCode(byte)).join("");
  return ORDER_PREFIX + btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Reads an order, or a link or message with one in it. Line breaks that a chat app put in are ignored. */
export function orderFromText(raw: string): SignedOrder | null {
  const found = /okpad-order-1\.([A-Za-z0-9_-]+)/.exec(raw.replace(/\s/g, ""));
  if (!found || found[1]!.length !== ORDER_CHARS) return null;
  try {
    const packed = bytesToHex(Uint8Array.from(atob(found[1]!.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0)));
    let at = 2;
    const next = (bytes: number): Hex => `0x${packed.slice(at, (at += bytes * 2))}`;
    const contract = getAddress(next(20));
    const [chest, tile, spend, minCoinsOut, nonce, deadline] = NUMBER_FIELDS.map(([, width]) => hexToBigInt(next(width))) as [bigint, bigint, bigint, bigint, bigint, bigint];
    if (tile >= BigInt(MAP_TILES)) return null;
    return { contract, chest, tile: Number(tile), spend, minCoinsOut, nonce, deadline, publicKey: next(PUBLIC_KEY_BYTES), signature: next(SIGNATURE_BYTES) };
  } catch {
    return null;
  }
}

/** The public half of a commander key as someone may paste it. */
export function readPublicKey(raw: string): Hex | null {
  const found = /0x[0-9a-fA-F]+/.exec(raw.replace(/\s/g, ""))?.[0];
  return found && size(found as Hex) === PUBLIC_KEY_BYTES && found.length === 2 + PUBLIC_KEY_BYTES * 2 ? (found.toLowerCase() as Hex) : null;
}

/** One war chest as the page gets it. A coin the site does not list has no address, name or picture here. */
export type ChestInfo = {
  id: number;
  coin: { address: string | null; name: string; symbol: string; image: string; warning?: string };
  opener: string;
  balance: string;
  maxPerTile: string;
  nonce: number;
  keyHash: Hex;
};
export type ChestList = {
  /** One page, fullest chests first. */
  chests: ChestInfo[];
  total: number;
  page: number;
  pages: number;
  /** There are more chests than are read in one go. The others open by their number. */
  partial: boolean;
  /** When X Layer was read, in ms. */
  readAt: number;
  example?: true;
};

type OrderRow = Pick<ChestRow, "balance" | "maxPerTile" | "nonce" | "keyHash">;

/** Why an order can't run right now, in plain words, or null. The contract checks all of this again. */
export function orderProblem(order: SignedOrder, now: { contract: Address | null; chest: OrderRow; price: bigint | null; seconds: number }): string | null {
  const { chest, price } = now;
  const okb = (value: bigint) => `${formatUnits(value, 18)} OKB`;
  if (order.contract.toLowerCase() !== now.contract?.toLowerCase()) return "This order was signed for another contract, so it can't run here.";
  if (order.nonce < chest.nonce) return "This order was already used or cancelled. Ask the commander for a new one.";
  if (order.deadline <= BigInt(Math.floor(now.seconds))) return "This order has expired. Nothing was spent. Ask the commander for a new one.";
  if (keccak256(order.publicKey) !== chest.keyHash) return "This order was signed with a key that is not this war chest's commander key.";
  if (order.nonce > chest.nonce) return "Another order of this war chest has to run before this one.";
  if (order.spend > chest.maxPerTile) return `This order spends ${okb(order.spend)}, and the war chest allows ${okb(chest.maxPerTile)} per order.`;
  if (order.spend > chest.balance) return `This order spends ${okb(order.spend)}, and the war chest holds ${okb(chest.balance)}.`;
  if (price !== null && price > order.spend) return `Someone took ${tileName(order.tile)} first, so it costs more than this order spends. It needs a new order, or time for the price to fall.`;
  return null;
}

/** Short name of a commander key, to tell two apart. */
export function keyName(keyHash: string): string {
  return `${keyHash.slice(2, 6)} ${keyHash.slice(6, 10)}`.toUpperCase();
}
