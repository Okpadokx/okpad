/** The war chest contract as the server, the page and the guard need it. Orders are in lib/chestOrder.ts, so pages without war chests do not load them. */
import type { Address, Hex } from "viem";

export const PUBLIC_KEY_BYTES = 1_952;
export const SIGNATURE_BYTES = 3_309;

const chestTuple = {
  type: "tuple",
  components: [
    { name: "coin", type: "address" },
    { name: "opener", type: "address" },
    { name: "balance", type: "uint128" },
    { name: "maxPerTile", type: "uint128" },
    { name: "nonce", type: "uint64" },
    { name: "keyHash", type: "bytes32" },
  ],
} as const;
const id = { name: "id", type: "uint256" } as const;

export const warChestAbi = [
  { type: "function", name: "chestCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "chestCountOf", stateMutability: "view", inputs: [{ name: "coin", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "chestPage", stateMutability: "view", inputs: [{ name: "coin", type: "address" }, { name: "from", type: "uint256" }, { name: "count", type: "uint256" }], outputs: [{ type: "uint256[]" }] },
  { type: "function", name: "chest", stateMutability: "view", inputs: [id], outputs: [chestTuple] },
  { type: "function", name: "open", stateMutability: "payable", inputs: [{ name: "coin", type: "address" }, { name: "publicKey", type: "bytes" }, { name: "maxPerTile", type: "uint128" }], outputs: [id] },
  { type: "function", name: "fund", stateMutability: "payable", inputs: [id], outputs: [] },
  { type: "function", name: "withdraw", stateMutability: "nonpayable", inputs: [id, { name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "setCommander", stateMutability: "nonpayable", inputs: [id, { name: "publicKey", type: "bytes" }, { name: "maxPerTile", type: "uint128" }], outputs: [] },
  {
    type: "function",
    name: "execute",
    stateMutability: "nonpayable",
    inputs: [id, { name: "tile", type: "uint16" }, { name: "spend", type: "uint256" }, { name: "minCoinsOut", type: "uint256" }, { name: "deadline", type: "uint256" }, { name: "publicKey", type: "bytes" }, { name: "signature", type: "bytes" }],
    outputs: [{ name: "burned", type: "uint256" }],
  },
  { type: "event", name: "ChestOpened", inputs: [{ ...id, indexed: true }, { name: "coin", type: "address", indexed: true }, { name: "opener", type: "address", indexed: true }, { name: "keyHash", type: "bytes32", indexed: false }] },
  {
    type: "event",
    name: "OrderExecuted",
    inputs: [{ ...id, indexed: true }, { name: "tile", type: "uint16", indexed: true }, { name: "submitter", type: "address", indexed: true }, { name: "nonce", type: "uint64", indexed: false }, { name: "spend", type: "uint256", indexed: false }, { name: "burned", type: "uint256", indexed: false }],
  },
  ...["UnknownChest", "UnsupportedCoin", "OnlyOpener", "ZeroAmount", "BadKeyLength", "BadSignatureLength", "WrongKey", "BadSignature", "OrderExpired", "AboveSpendLimit", "NotEnoughOkb", "PaymentFailed",
    // From the map itself, passed on when an order's capture fails.
    "UnknownTile", "UnknownCoin", "UnsupportedPair", "PriceTooLow", "PriceMoved", "Expired", "TooFewCoins", "PoolCannotFill"].map((name) => ({ type: "error" as const, name, inputs: [] as const })),
] as const;

export type ChestRow = { coin: Address; opener: Address; balance: bigint; maxPerTile: bigint; nonce: bigint; keyHash: Hex };
