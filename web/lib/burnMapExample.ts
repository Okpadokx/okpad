/**
 * Invented coins, wallets and captures for working on the map without a contract. lib/burnMapServer.ts loads
 * this only when BURN_MAP_EXAMPLE is on, which a production build cannot be, and the page labels it.
 */
import { createHash } from "node:crypto";
import { MAP_COLUMNS, MAP_TILES, MIN_PRICE, neighbours, priceAt } from "./burnMap.ts";
import { buildMap, type CoinInfo, type MapState, type RawCapture } from "./burnMapServer.ts";

const eye = (x: number, y: number, r = 7, p = 3.4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff"/><circle cx="${x + 1}" cy="${y + 1}" r="${p}" fill="#15120f"/>`;
const smile = (x: number, y: number, w: number, c = "#15120f", s = 3) => `<path d="M${x - w} ${y}Q${x} ${y + w} ${x + w} ${y}" fill="none" stroke="${c}" stroke-width="${s}" stroke-linecap="round"/>`;

/** Name, ticker, background, drawing. */
const ART: [string, string, string, string][] = [
  ["Bogfrog", "BOG", "#f6c945", `<ellipse cx="50" cy="66" rx="38" ry="30" fill="#3fa34d"/><circle cx="30" cy="36" r="15" fill="#3fa34d"/><circle cx="70" cy="36" r="15" fill="#3fa34d"/>${eye(30, 35, 9, 4.5)}${eye(70, 35, 9, 4.5)}<path d="M22 64Q50 84 78 64" fill="none" stroke="#17451f" stroke-width="4" stroke-linecap="round"/><circle cx="24" cy="66" r="5" fill="#f08a7a"/><circle cx="76" cy="66" r="5" fill="#f08a7a"/>`],
  ["Midnight Cat", "MEOW", "#6d5bd0", `<path d="M20 24l16 14h28l16-14v36c0 18-14 28-30 28S20 78 20 60z" fill="#17141f"/><ellipse cx="37" cy="54" rx="8" ry="9" fill="#ffe45c"/><ellipse cx="63" cy="54" rx="8" ry="9" fill="#ffe45c"/><rect x="35.500" y="47" width="3" height="14" rx="1.500"/><rect x="61.500" y="47" width="3" height="14" rx="1.500"/><path d="M46 68h8l-4 5z" fill="#ff8fa3"/><path d="M8 62l16 3M8 74l16-2M92 62l-16 3M92 74l-16-2" stroke="#cfc7ff" stroke-width="2"/>`],
  ["Toastie", "TOAST", "#3aa7d9", `<path d="M18 40c-8-22 20-24 32-24s40 2 32 24v40c0 5-3 7-8 7H26c-5 0-8-2-8-7z" fill="#a8622a"/><path d="M25 41c-6-16 15-18 25-18s31 2 25 18v36c0 3-1 4-4 4H29c-3 0-4-1-4-4z" fill="#f4d29b"/>${eye(39, 50)}${eye(61, 50)}${smile(50, 62, 9)}<rect x="60" y="22" width="16" height="14" rx="3" fill="#ffe86b" transform="rotate(18 68 29)"/>`],
  ["Little Rocket", "LIFT", "#101b3d", `<circle cx="16" cy="20" r="2" fill="#fff"/><circle cx="84" cy="30" r="2" fill="#fff"/><circle cx="78" cy="74" r="1.500" fill="#fff"/><circle cx="20" cy="66" r="1.500" fill="#fff"/><path d="M42 74h16l-8 22z" fill="#ffb02e"/><path d="M45 74h10l-5 13z" fill="#fff2b0"/><path d="M34 56L20 76l16-4zM66 56l14 20-16-4z" fill="#e5484d"/><path d="M50 6c18 16 18 42 14 68H36C32 48 32 22 50 6z" fill="#eef2f8"/><path d="M50 6c8 7 12 15 14 24H36c2-9 6-17 14-24z" fill="#e5484d"/><circle cx="50" cy="44" r="9" fill="#2f6fde" stroke="#a9b7cc" stroke-width="3"/>`],
  ["Peel", "PEEL", "#1f8f6b", `<path d="M22 20c0 40 22 62 58 60 4 0 6 6 2 8C40 98 8 66 12 22c0-5 10-6 10-2z" fill="#ffd93b"/><path d="M22 20c6 34 26 54 58 60" fill="none" stroke="#e0ab12" stroke-width="3"/><path d="M12 22c0-8 10-8 10-2z" fill="#6b4a12"/>${eye(33, 54, 6, 3)}${eye(47, 66, 6, 3)}`],
  ["Ghostly", "BOO", "#ff7a59", `<path d="M20 88V46a30 30 0 0160 0v42l-10-9-10 9-10-9-10 9-10-9z" fill="#fff"/><ellipse cx="39" cy="46" rx="6" ry="9" fill="#23202b"/><ellipse cx="61" cy="46" rx="6" ry="9" fill="#23202b"/><ellipse cx="50" cy="64" rx="6" ry="8" fill="#23202b"/>`],
  ["Slice", "SLICE", "#2c3e63", `<path d="M12 24Q50 2 88 24L50 94z" fill="#f7c04a"/><path d="M12 24Q50 2 88 24l-5 9Q50 13 17 33z" fill="#b5651d"/><circle cx="38" cy="42" r="8" fill="#d8372a"/><circle cx="62" cy="44" r="8" fill="#d8372a"/><circle cx="50" cy="66" r="7" fill="#d8372a"/><circle cx="51" cy="33" r="3" fill="#3f8f3a"/><circle cx="44" cy="56" r="3" fill="#3f8f3a"/>`],
  ["Quackers", "QUACK", "#4cc3e8", `<path d="M0 78q12-8 25 0t25 0 25 0 25 0v22H0z" fill="#1d7fb5"/><path d="M20 58c0 20 14 26 32 26s34-8 34-28c-8 6-16 6-24 2-6-2-10-2-14 0z" fill="#ffd21f"/><circle cx="38" cy="38" r="20" fill="#ffd21f"/><path d="M8 40q8-8 14-2v8q-8 2-14-6z" fill="#ff8a1f"/>${eye(34, 34, 5, 3)}`],
  ["Grizz", "GRIZZ", "#c9e265", `<circle cx="24" cy="28" r="13" fill="#7a4a26"/><circle cx="76" cy="28" r="13" fill="#7a4a26"/><circle cx="24" cy="28" r="6" fill="#c08a5c"/><circle cx="76" cy="28" r="6" fill="#c08a5c"/><circle cx="50" cy="54" r="36" fill="#7a4a26"/><ellipse cx="50" cy="66" rx="17" ry="14" fill="#d9ab7d"/><ellipse cx="50" cy="59" rx="7" ry="5" fill="#20140c"/><circle cx="35" cy="46" r="4" fill="#20140c"/><circle cx="65" cy="46" r="4" fill="#20140c"/>${smile(50, 67, 7, "#20140c")}`],
  ["Bonehead", "BONE", "#b3202c", `<path d="M50 10c24 0 38 16 38 36 0 14-8 20-14 24v14H26V70c-6-4-14-10-14-24 0-20 14-36 38-36z" fill="#f4efe4"/><circle cx="34" cy="48" r="11" fill="#1c1212"/><circle cx="66" cy="48" r="11" fill="#1c1212"/><path d="M50 58l6 11H44z" fill="#1c1212"/><path d="M38 74v12M46 74v12M54 74v12M62 74v12" stroke="#1c1212" stroke-width="3"/>`],
  ["Sunny", "SUN", "#2f7fe0", `<g fill="#ffb321">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path d="M44 20L50 2l6 18z" transform="rotate(${a} 50 50)"/>`).join("")}</g><circle cx="50" cy="50" r="28" fill="#ffd84a"/><path d="M28 42h20c0 12-18 12-20 0zM52 42h20c-2 12-20 12-20 0z" fill="#1a1a22"/><path d="M28 42h44" stroke="#1a1a22" stroke-width="4"/>${smile(50, 60, 10)}`],
  ["Sporeling", "SPORE", "#f2b8c6", `<path d="M36 54h28l5 34H31z" fill="#fff4e2"/><path d="M8 56c0-26 18-44 42-44s42 18 42 44c-20 8-64 8-84 0z" fill="#d6293a"/><circle cx="32" cy="36" r="8" fill="#fff"/><circle cx="60" cy="26" r="7" fill="#fff"/><circle cx="74" cy="46" r="7" fill="#fff"/><circle cx="48" cy="48" r="5" fill="#fff"/><circle cx="43" cy="69" r="3.500" fill="#2a1a16"/><circle cx="57" cy="69" r="3.500" fill="#2a1a16"/>${smile(50, 75, 4, "#2a1a16", 2.5)}`],
  ["Visitor", "BEAM", "#1b1236", `<path d="M50 10c24 0 34 18 34 36 0 22-20 44-34 44S16 68 16 46c0-18 10-36 34-36z" fill="#8ce05a"/><path d="M24 44c14-4 22 6 22 18-12 2-22-6-22-18zM76 44c-14-4-22 6-22 18 12 2 22-6 22-18z" fill="#0d1408"/><circle cx="33" cy="50" r="3" fill="#fff"/><circle cx="62" cy="50" r="3" fill="#fff"/>${smile(50, 74, 5, "#26521a")}`],
  ["Boxbot", "BOLT", "#ffb000", `<path d="M50 8v14" stroke="#4a5568" stroke-width="4"/><circle cx="50" cy="8" r="5" fill="#e5484d"/><rect x="16" y="22" width="68" height="58" rx="12" fill="#8fa3bd"/><rect x="24" y="34" width="52" height="24" rx="8" fill="#182234"/><circle cx="38" cy="46" r="6" fill="#4ff0d0"/><circle cx="62" cy="46" r="6" fill="#4ff0d0"/><path d="M34 69h32" stroke="#182234" stroke-width="5" stroke-dasharray="5 3"/><rect x="8" y="42" width="8" height="18" rx="3" fill="#5c6f8a"/><rect x="84" y="42" width="8" height="18" rx="3" fill="#5c6f8a"/>`],
  ["Prickles", "PRICK", "#f28a4b", `<path d="M38 88V28a12 12 0 0124 0v60z" fill="#2f8f4e"/><path d="M38 62H26a8 8 0 01-8-8V44M62 54h12a8 8 0 008-8V36" fill="none" stroke="#2f8f4e" stroke-width="13" stroke-linecap="round"/><path d="M26 82h48l-5 18H31z" fill="#8e3b1f"/><circle cx="50" cy="16" r="7" fill="#ff5fa2"/><circle cx="45" cy="40" r="3" fill="#102a18"/><circle cx="56" cy="40" r="3" fill="#102a18"/>${smile(50, 46, 5, "#102a18", 2.5)}`],
  ["Dozen", "DOZEN", "#7fd6c2", `<circle cx="50" cy="50" r="40" fill="#c98645"/><path d="M50 12c24 0 37 18 37 37 0 8-7 6-10 13-4 8-13 4-19 10-7 6-16-2-24-1-9 0-9-10-14-16-14-18 4-43 30-43z" fill="#ff7bb0"/><circle cx="50" cy="50" r="13" fill="#7fd6c2"/><g stroke-width="4" stroke-linecap="round"><path d="M30 34l5 4" stroke="#fff"/><path d="M62 24l5-3" stroke="#ffe45c"/><path d="M74 46l1 6" stroke="#4cc3e8"/><path d="M28 54l-3 5" stroke="#ffe45c"/><path d="M46 22l-5-2" stroke="#4cc3e8"/><path d="M66 66l5-2" stroke="#fff"/></g>`],
  ["Waddle", "WADL", "#cfe8ff", `<ellipse cx="50" cy="56" rx="32" ry="38" fill="#1b2533"/><path d="M50 34c-26-18-28 40-20 48 8 10 32 10 40 0 8-8 6-66-20-48z" fill="#fff"/><path d="M42 50h16l-8 11z" fill="#ff9d1f"/><circle cx="39" cy="44" r="4" fill="#111"/><circle cx="61" cy="44" r="4" fill="#111"/><ellipse cx="38" cy="93" rx="11" ry="5" fill="#ff9d1f"/><ellipse cx="62" cy="93" rx="11" ry="5" fill="#ff9d1f"/>`],
  ["Ember Fox", "EMBR", "#17363d", `<path d="M14 14l26 18h20l26-18v34c0 20-24 42-36 42S14 68 14 48z" fill="#f26a1b"/><path d="M14 48c14 0 30 14 36 42C38 90 14 68 14 48zM86 48c-14 0-30 14-36 42 12 0 36-22 36-42z" fill="#fff3e6"/><circle cx="34" cy="50" r="4.500" fill="#1a0f08"/><circle cx="66" cy="50" r="4.500" fill="#1a0f08"/><circle cx="50" cy="86" r="6" fill="#1a0f08"/>`],
  ["Snake Eyes", "DICE", "#0e7a4a", `<rect x="16" y="16" width="68" height="68" rx="14" fill="#fff" transform="rotate(-10 50 50)"/><g transform="rotate(-10 50 50)" fill="#c81e3a"><circle cx="50" cy="50" r="8"/><circle cx="32" cy="32" r="7"/><circle cx="68" cy="68" r="7"/><circle cx="32" cy="68" r="7"/><circle cx="68" cy="32" r="7"/></g>`],
  ["Big Wave", "WAVE", "#ffe3b3", `<circle cx="70" cy="28" r="14" fill="#e8472e"/><path d="M0 100V60C10 30 34 18 56 26c18 7 18 26 4 28-8 1-12-6-8-11-14 0-18 20-6 30 14 12 38 8 54-3v30z" fill="#1f5fa8"/><path d="M0 60C10 30 34 18 56 26c18 7 18 26 4 28-8 1-12-6-8-11" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><path d="M0 84q14-8 28 0t28 2 44-6v20H0z" fill="#123e73"/>`],
  ["Third Eye", "SEE", "#ef476f", `<path d="M4 50Q50 4 96 50 50 96 4 50z" fill="#fff"/><circle cx="50" cy="50" r="21" fill="#2dbfa4"/><circle cx="50" cy="50" r="11" fill="#11141c"/><circle cx="57" cy="43" r="5" fill="#fff"/><path d="M50 12V2M26 20l-6-9M74 20l6-9" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`],
  ["Bloom", "BLOOM", "#264653", `<g fill="#ffb4d2">${[0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="50" cy="24" rx="15" ry="19" transform="rotate(${a} 50 50)"/>`).join("")}</g><circle cx="50" cy="50" r="17" fill="#ffd23f"/><circle cx="44" cy="48" r="2.500"/><circle cx="56" cy="48" r="2.500"/>${smile(50, 53, 5, "#111", 2.5)}`],
  ["Red Panda", "TAIL", "#87c38f", `<path d="M14 18l20 8h32l20-8v36c0 20-18 34-36 34S14 74 14 54z" fill="#b5441f"/><ellipse cx="32" cy="42" rx="12" ry="9" fill="#fff"/><ellipse cx="68" cy="42" rx="12" ry="9" fill="#fff"/><ellipse cx="50" cy="70" rx="18" ry="14" fill="#fff"/><circle cx="35" cy="48" r="5" fill="#1b0d08"/><circle cx="65" cy="48" r="5" fill="#1b0d08"/><ellipse cx="50" cy="64" rx="6" ry="4" fill="#1b0d08"/>${smile(50, 70, 6, "#1b0d08", 2.5)}`],
  ["Cube", "CUBE", "#e8e3d8", `<path d="M50 8l38 21v42L50 92 12 71V29z" fill="#3d5af1"/><path d="M50 8l38 21-38 21-38-21z" fill="#8ea2ff"/><path d="M50 50l38-21v42L50 92z" fill="#22339c"/><path d="M50 22l12 7-12 7-12-7z" fill="#fff" opacity=".6"/>`],
  ["Goldfish", "GILL", "#0f4c75", `<path d="M66 50l28-22v44z" fill="#ff9f1c"/><ellipse cx="44" cy="50" rx="36" ry="24" fill="#ff7a1a"/><path d="M40 26q16-14 24 4zM40 74q12 14 22 0z" fill="#ff9f1c"/>${eye(26, 44, 7, 4)}<path d="M46 38q8 12 0 24M58 40q6 10 0 20" fill="none" stroke="#ffc97a" stroke-width="3"/><circle cx="12" cy="24" r="4" fill="#bfe3ff"/><circle cx="20" cy="12" r="3" fill="#bfe3ff"/>`],
  ["Tiny King", "CROWN", "#5a189a", `<path d="M10 30l20 18L50 14l20 34 20-18-8 48H18z" fill="#ffd23f"/><rect x="18" y="74" width="64" height="12" rx="3" fill="#e0a800"/><circle cx="50" cy="60" r="7" fill="#e5484d"/><circle cx="30" cy="63" r="5" fill="#38b6ff"/><circle cx="70" cy="63" r="5" fill="#38b6ff"/><circle cx="50" cy="13" r="5" fill="#fff"/><circle cx="10" cy="29" r="5" fill="#fff"/><circle cx="90" cy="29" r="5" fill="#fff"/>`],
];

const hex = (seed: string, bytes = 20) => "0x" + createHash("sha256").update(seed).digest("hex").slice(0, bytes * 2);
const picture = (background: string, art: string) =>
  "data:image/svg+xml;base64," + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 100 100"><rect width="100" height="100" fill="${background}"/>${art}</svg>`).toString("base64");

const COINS = ART.map(([name, symbol, background, art]) => ({ address: hex("okpad example coin " + symbol), info: { name, symbol, image: picture(background, art) } satisfies CoinInfo }));
/** One coin that the site hides, to see how neutral land looks. */
const HIDDEN = { address: hex("okpad example hidden coin"), info: null };
const ALL = [...COINS.slice(0, 13), HIDDEN];
/** How much each coin fights. A few big ones, then a long tail. */
const WEIGHT = ALL.map((_, i) => 1 / (i + 2.2) ** 0.8);

/** Coin, balance and limit in 0.001 OKB, nonce. */
const CHESTS = [[0, 2140, 40, 31], [1, 960, 25, 12], [3, 510, 20, 7], [9, 120, 10, 2], [0, 85, 10, 0], [6, 60, 15, 3], [2, 45, 5, 1], [5, 30, 5, 0], [8, 20, 8, 4], [7, 12, 6, 0], [1, 0, 5, 0], [4, 0, 10, 1]].map(([coin, balance, max, nonce], i) => ({
  id: ((i * 5) % 12) + 1,
  coin: COINS[coin!]!.address as `0x${string}`,
  opener: hex("okpad example opener " + i) as `0x${string}`,
  balance: BigInt(balance!) * 10n ** 15n,
  maxPerTile: BigInt(max!) * 10n ** 15n,
  nonce: BigInt(nonce!),
  keyHash: hex("okpad example key " + i, 32) as `0x${string}`,
}));

export function exampleChests() {
  return { rows: CHESTS, total: CHESTS.length, info: new Map(ALL.map((c) => [c.address, c.info])) };
}

type Sim = { at: number; random: () => number; tiles: { coin: string; by: string; takenAt: bigint; paid: bigint }[]; stats: Map<string, { captures: number; okbSpent: bigint; burned: bigint }>; captures: RawCapture[]; order: number };
let sim: Sim | null = null;

function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOBODY = "0x" + "0".repeat(40);
const START_AT = [[2, 2], [7, 2], [2, 7], [6, 6], [9, 5], [5, 0], [0, 4], [8, 9], [4, 9], [0, 0], [9, 0], [4, 4], [0, 9], [9, 8]] as const;

function pick(s: Sim): number {
  let left = s.random() * WEIGHT.reduce((a, b) => a + b, 0);
  for (let i = 0; i < WEIGHT.length; i += 1) if ((left -= WEIGHT[i]!) < 0) return i;
  return 0;
}

/** One capture: a coin grows from its own land, mostly in blocks, and sometimes raids a neighbour. */
function capture(s: Sim, at: number) {
  const coin = pick(s);
  const { address } = ALL[coin]!;
  const [homeX, homeY] = START_AT[coin]!;
  const mine = s.tiles.flatMap((t, i) => (t.coin === address ? [i] : []));
  let target = homeY * MAP_COLUMNS + homeX;
  if (mine.length > 0) {
    const edge = new Map<number, number>();
    for (const id of mine) for (const next of neighbours(id)) if (next >= 0 && s.tiles[next]!.coin !== address) edge.set(next, (edge.get(next) ?? 0) + 1);
    let best = -Infinity;
    for (const [id, touching] of edge) {
      const x = id % MAP_COLUMNS;
      const y = Math.floor(id / MAP_COLUMNS);
      const far = Math.max(Math.abs(x - homeX), Math.abs(y - homeY));
      const cost = Number(priceAt({ ...s.tiles[id]!, coin: 0, takenAt: Number(s.tiles[id]!.takenAt) }, at)) / Number(MIN_PRICE);
      const score = touching * 1.6 - far * 0.3 - Math.log2(cost) * 0.8 + s.random() * 2.4;
      if (score > best) [best, target] = [score, id];
    }
  }
  const tile = s.tiles[target]!;
  const price = priceAt({ coin: 0, takenAt: Number(tile.takenAt), paid: tile.paid }, at);
  const keen = s.random();
  const paid = (price * BigInt(Math.round(100 + (keen > 0.93 ? 2600 : keen > 0.75 ? 500 : 60) * s.random()))) / 100n;
  const by = CHESTS.some((c) => c.coin === address) && s.random() < 0.3 ? hex("okpad example command") : hex("okpad example wallet " + coin + Math.floor(s.random() * 7));
  const burned = (paid * BigInt(Math.round(2_400_000 + 900_000 * WEIGHT[coin]! * 10)) * BigInt(coin * 3 + 4)) / 10n;
  const stats = s.stats.get(address) ?? { captures: 0, okbSpent: 0n, burned: 0n };
  s.stats.set(address, { captures: stats.captures + 1, okbSpent: stats.okbSpent + paid, burned: stats.burned + burned });
  s.captures.push({ tile: target, coin: address, previousCoin: tile.takenAt === 0n ? NOBODY : tile.coin, by, at, okb: paid, burned, tx: hex(`tx${s.order}`, 32), order: s.order });
  s.captures.splice(0, s.captures.length - 60);
  s.order += 1;
  s.tiles[target] = { coin: address, by, takenAt: BigInt(at), paid };
}

/** Starts with four days of history and then adds a capture every few minutes. */
export function exampleMap(): MapState {
  const now = Math.floor(Date.now() / 1000);
  if (!sim) {
    sim = { at: now, random: mulberry(196), tiles: Array.from({ length: MAP_TILES }, () => ({ coin: NOBODY, by: NOBODY, takenAt: 0n, paid: 0n })), stats: new Map(), captures: [], order: 1 };
    const history = 58;
    for (let i = 0; i < history; i += 1) capture(sim, now - 40 - Math.round(4 * 86_400 * (1 - i / history) ** 1.6));
  }
  while (sim.at + 240 <= now) capture(sim, (sim.at += 240));
  return buildMap({ now, readAt: Date.now(), tiles: sim.tiles, captures: sim.captures, stats: sim.stats, command: hex("okpad example command"), info: new Map(ALL.map((c) => [c.address, c.info])) });
}
