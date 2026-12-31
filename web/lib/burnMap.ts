/** Burn Map rules and shapes shared by the server, the page and the share picture. No network in here. */

export const MAP_COLUMNS = 10;
export const MAP_ROWS = 10;
export const MAP_TILES = MAP_COLUMNS * MAP_ROWS;
export const MIN_PRICE = 5_000_000_000_000_000n;
export const DECAY_SECONDS = 86_400;
/** Next price in percent of what was paid. */
export const NEXT_PRICE_PCT = 125n;

const tileType = {
  type: "tuple[]",
  components: [
    { name: "coin", type: "address" },
    { name: "by", type: "address" },
    { name: "takenAt", type: "uint64" },
    { name: "paid", type: "uint128" },
  ],
} as const;
const statsType = {
  type: "tuple[]",
  components: [
    { name: "tiles", type: "uint32" },
    { name: "captures", type: "uint32" },
    { name: "okbSpent", type: "uint128" },
    { name: "burned", type: "uint256" },
  ],
} as const;

export const burnMapAbi = [
  { type: "function", name: "priceOf", stateMutability: "view", inputs: [{ name: "tile", type: "uint16" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "tiles", stateMutability: "view", inputs: [{ name: "from", type: "uint16" }, { name: "count", type: "uint16" }], outputs: [tileType] },
  { type: "function", name: "statsOfMany", stateMutability: "view", inputs: [{ name: "coins", type: "address[]" }], outputs: [statsType] },
  { type: "function", name: "supported", stateMutability: "view", inputs: [{ name: "coin", type: "address" }], outputs: [{ type: "bool" }] },
  {
    type: "function",
    name: "take",
    stateMutability: "payable",
    inputs: [
      { name: "tile", type: "uint16" },
      { name: "coin", type: "address" },
      { name: "maxPrice", type: "uint256" },
      { name: "minCoinsOut", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "burned", type: "uint256" }],
  },
  {
    type: "event",
    name: "TileTaken",
    inputs: [
      { name: "tile", type: "uint16", indexed: true },
      { name: "coin", type: "address", indexed: true },
      { name: "by", type: "address", indexed: true },
      { name: "previousCoin", type: "address", indexed: false },
      { name: "okbSpent", type: "uint256", indexed: false },
      { name: "burned", type: "uint256", indexed: false },
      { name: "nextPrice", type: "uint256", indexed: false },
    ],
  },
  ...["UnknownTile", "UnknownCoin", "UnsupportedPair", "PriceTooLow", "PriceMoved", "Expired", "TooFewCoins", "PoolCannotFill"].map((name) => ({ type: "error" as const, name, inputs: [] as const })),
] as const;

/** One coin on the map. A hidden or unknown coin has no address, name or picture here, only its place. */
export type MapCoin = {
  address: string | null;
  name: string;
  symbol: string;
  image: string;
  /** Shown next to the name when the coin uses OKPad's name or links. */
  warning?: string;
  tiles: number;
  captures: number;
  okbSpent: string;
  burned: string;
};

/** [coin index or -1, wallet, taken at in seconds, OKB paid in wei] */
export type TileRow = [number, string, number, string];

export type MapCapture = {
  id: string;
  tile: number;
  coin: number;
  previous: number;
  by: string;
  at: number;
  okb: string;
  /** Taken by a war chest: X Layer checked the commander's ML-DSA-65 signature in this transaction. */
  signed?: true;
  /** Missing when only the tile itself was read, not the event. */
  burned?: string;
  tx?: string;
};

export type MapPayload = {
  version: string;
  /** Seconds, by X Layer's clock. */
  now: number;
  /** When X Layer was last read, in ms. */
  readAt: number;
  example?: true;
  coins: MapCoin[];
  tiles: TileRow[];
  feed: MapCapture[];
};

export type Tile = { coin: number; by: string; takenAt: number; paid: bigint };

export function readTiles(rows: readonly TileRow[]): Tile[] {
  return Array.from({ length: MAP_TILES }, (_, i) => {
    const row = rows[i];
    return row && row[0] >= 0 ? { coin: row[0], by: row[1], takenAt: row[2], paid: BigInt(row[3]) } : { coin: -1, by: "", takenAt: 0, paid: 0n };
  });
}

/** Rows A to J from the top, columns 1 to 10 from the left: tile 0 is A1, tile 99 is J10. */
export function tileName(id: number): string {
  return String.fromCharCode(65 + Math.floor(id / MAP_COLUMNS)) + ((id % MAP_COLUMNS) + 1);
}

export function tileFromName(raw: string | null | undefined): number | null {
  const match = /^([A-Ja-j])([1-9]\d?)$/.exec((raw ?? "").trim());
  if (!match) return null;
  const column = Number(match[2]);
  return column <= MAP_COLUMNS ? (match[1]!.toUpperCase().charCodeAt(0) - 65) * MAP_COLUMNS + column - 1 : null;
}

/** Price right after a capture. The contract rounds the same way. */
export function startPrice(paid: bigint): bigint {
  const next = (paid * NEXT_PRICE_PCT) / 100n;
  return next > MIN_PRICE ? next : MIN_PRICE;
}

/** Same straight line as the contract's priceOf. `now` in seconds, fractions allowed for a smooth display. */
export function priceAt(tile: Pick<Tile, "coin" | "takenAt" | "paid">, now: number): bigint {
  if (tile.takenAt === 0) return MIN_PRICE;
  const start = startPrice(tile.paid);
  const ms = Math.max(0, Math.round((now - tile.takenAt) * 1000));
  const span = DECAY_SECONDS * 1000;
  if (ms >= span) return MIN_PRICE;
  return start - ((start - MIN_PRICE) * BigInt(ms)) / BigInt(span);
}

/** Seconds until the tile costs the lowest price again. 0 when it already does. */
export function secondsToFloor(tile: Pick<Tile, "takenAt" | "paid">, now: number): number {
  if (tile.takenAt === 0 || startPrice(tile.paid) === MIN_PRICE) return 0;
  return Math.max(0, tile.takenAt + DECAY_SECONDS - now);
}

/** Up, right, down, left. -1 is the edge of the map. */
export function neighbours(id: number): [number, number, number, number] {
  const column = id % MAP_COLUMNS;
  return [
    id >= MAP_COLUMNS ? id - MAP_COLUMNS : -1,
    column < MAP_COLUMNS - 1 ? id + 1 : -1,
    id < MAP_TILES - MAP_COLUMNS ? id + MAP_COLUMNS : -1,
    column > 0 ? id - 1 : -1,
  ];
}

/** Coins that hold land, most tiles first. Hidden coins are left out. */
export function standings(coins: readonly MapCoin[]): number[] {
  return coins
    .map((_, i) => i)
    .filter((i) => coins[i]!.address !== null && (coins[i]!.tiles > 0 || coins[i]!.captures > 0))
    .sort((a, b) => coins[b]!.tiles - coins[a]!.tiles || Number(BigInt(coins[b]!.okbSpent) - BigInt(coins[a]!.okbSpent)));
}

/** "7h 12m", "4m", "under a minute". */
export function spanText(seconds: number): string {
  if (seconds < 60) return "under a minute";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function agoText(seconds: number): string {
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${Math.floor(seconds)}s ago`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

/** OKB with a fixed number of places, so a falling price does not jump about. */
export function okbFixed(value: bigint, places: number): string {
  const unit = 10n ** BigInt(18 - places);
  const rounded = value / unit;
  const text = rounded.toString().padStart(places + 1, "0");
  return text.slice(0, -places) + "." + text.slice(-places);
}

/** Rounded up to six places, so that the amount typed for someone always covers the price. */
export function priceToPay(price: bigint): bigint {
  const unit = 10n ** 12n;
  return ((price + unit - 1n) / unit) * unit;
}

/** Spending this many times the price has to be ticked by hand. */
export const CONFIRM_OVER = 2n;

export function needsConfirm(amount: bigint, price: bigint): boolean {
  return amount > price * CONFIRM_OVER;
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
/** Coins with 18 decimals as "13.8M". */
export function coinsText(value: bigint): string {
  return compact.format(Number(value / 10n ** 12n) / 1e6);
}

/** A tile taken this recently gets a slightly brighter border. */
export const RECENT_SECONDS = 3_600;
