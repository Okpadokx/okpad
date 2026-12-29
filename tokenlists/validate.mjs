#!/usr/bin/env node
/**
 * Validates tokenlists/xlayer-196.tokenlist.json against the Uniswap Token Lists
 * schema (https://uniswap.org/tokenlist.schema.json) and checks that every entry
 * matches the quote registry in web/lib/quotes.ts and deployments/xlayer-196-quotes.json.
 *
 * Checks:
 *   - required top-level fields, list name/keyword/tag constraints
 *   - exactly 29 tokens, all on chainId 196
 *   - valid 0x + 40 hex addresses with correct EIP-55 checksums
 *   - 0 duplicate addresses (case-insensitive) and 0 duplicate symbols
 *   - decimals are integers in 0..255
 *   - every token tag is defined at list level
 *   - address, symbol, name, and decimals parity with web/lib/quotes.ts
 *   - address, symbol, and decimals parity with deployments/xlayer-196-quotes.json
 *
 * Usage: node tokenlists/validate.mjs
 * Exits 0 on success, 1 on any failure.
 */
import fs from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
const repoRoot = path.resolve(here, "..");
const listPath = path.join(here, "xlayer-196.tokenlist.json");

const errors = [];
const fail = (msg) => errors.push(msg);

// ---------------------------------------------------------------- Keccak-256
const MASK = (1n << 64n) - 1n;
const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const ROT = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];
const rotl = (x, n) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK);

function keccakF(s) {
  for (let round = 0; round < 24; round++) {
    const c = [0, 1, 2, 3, 4].map((x) => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
    const d = [0, 1, 2, 3, 4].map((x) => c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1));
    for (let i = 0; i < 25; i++) s[i] ^= d[i % 5];
    const b = new Array(25);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], ROT[x][y]);
      }
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        s[x + 5 * y] = b[x + 5 * y] ^ (~b[((x + 1) % 5) + 5 * y] & MASK & b[((x + 2) % 5) + 5 * y]);
      }
    }
    s[0] ^= RC[round];
  }
}

export function keccak256(bytes) {
  const rate = 136;
  const s = new Array(25).fill(0n);
  const padded = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate);
  padded.set(bytes);
  padded[bytes.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let j = 7; j >= 0; j--) lane = (lane << 8n) | BigInt(padded[off + i * 8 + j]);
      s[i] ^= lane;
    }
    keccakF(s);
  }
  let out = "";
  for (let i = 0; i < 4; i++) {
    let lane = s[i];
    for (let j = 0; j < 8; j++) {
      out += Number(lane & 0xffn).toString(16).padStart(2, "0");
      lane >>= 8n;
    }
  }
  return out;
}

export function toChecksumAddress(address) {
  const lower = address.toLowerCase().replace(/^0x/, "");
  const hash = keccak256(new TextEncoder().encode(lower));
  let out = "0x";
  for (let i = 0; i < 40; i++) {
    out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  }
  return out;
}

// Self-test Keccak and the EIP-55 encoder against known vectors.
{
  const empty = keccak256(new Uint8Array());
  if (empty !== "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470") {
    fail(`Keccak self-test failed: keccak256("") = ${empty}`);
  }
  const vectors = [
    "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
    "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
    "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
    "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
  ];
  for (const v of vectors) {
    if (toChecksumAddress(v) !== v) fail(`EIP-55 self-test failed for ${v}`);
  }
}

// ------------------------------------------------------- Uniswap list schema
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const isInt = (v) => Number.isInteger(v);

function checkString(value, label, { min = 0, max = Infinity, pattern } = {}) {
  if (typeof value !== "string") return fail(`${label} must be a string`);
  if (value.length < min || value.length > max) fail(`${label} length ${value.length} outside [${min}, ${max}]`);
  if (pattern && !pattern.test(value)) fail(`${label} "${value}" does not match ${pattern}`);
}

let list;
try {
  list = JSON.parse(fs.readFileSync(listPath, "utf8"));
} catch (err) {
  console.error(`Cannot read ${listPath}: ${err.message}`);
  process.exit(1);
}

const TOP_LEVEL = new Set(["name", "timestamp", "version", "tokens", "keywords", "tags", "logoURI", "tokenMap"]);
for (const key of Object.keys(list)) {
  if (!TOP_LEVEL.has(key)) fail(`Unknown top-level property "${key}"`);
}
for (const key of ["name", "timestamp", "version", "tokens"]) {
  if (!(key in list)) fail(`Missing required top-level property "${key}"`);
}
checkString(list.name, "name", { min: 1, max: 30, pattern: /^[\w ]+$/ });
if (
  typeof list.timestamp !== "string" ||
  Number.isNaN(Date.parse(list.timestamp)) ||
  !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(list.timestamp)
) {
  fail(`timestamp "${list.timestamp}" is not an ISO 8601 date-time`);
}
if (!list.version || typeof list.version !== "object") {
  fail("version must be an object");
} else {
  for (const key of Object.keys(list.version)) {
    if (!["major", "minor", "patch"].includes(key)) fail(`version has unknown property "${key}"`);
  }
  for (const key of ["major", "minor", "patch"]) {
    if (!isInt(list.version[key]) || list.version[key] < 0) fail(`version.${key} must be an integer >= 0`);
  }
}
if (list.logoURI !== undefined) checkString(list.logoURI, "logoURI", { min: 1 });
if (list.keywords !== undefined) {
  if (!Array.isArray(list.keywords)) fail("keywords must be an array");
  else {
    if (list.keywords.length > 20) fail("keywords has more than 20 items");
    if (new Set(list.keywords).size !== list.keywords.length) fail("keywords contains duplicates");
    list.keywords.forEach((k, i) => checkString(k, `keywords[${i}]`, { min: 1, max: 20, pattern: /^[\w ]+$/ }));
  }
}
const definedTags = new Set();
if (list.tags !== undefined) {
  if (!list.tags || typeof list.tags !== "object" || Array.isArray(list.tags)) fail("tags must be an object");
  else {
    const ids = Object.keys(list.tags);
    if (ids.length > 20) fail("tags has more than 20 entries");
    for (const id of ids) {
      definedTags.add(id);
      if (id.length < 1 || id.length > 10 || !/^\w+$/.test(id)) fail(`tag id "${id}" is invalid`);
      const tag = list.tags[id] ?? {};
      for (const key of Object.keys(tag)) {
        if (!["name", "description"].includes(key)) fail(`tag "${id}" has unknown property "${key}"`);
      }
      checkString(tag.name, `tags.${id}.name`, { min: 1, max: 20, pattern: /^[ \w]+$/ });
      checkString(tag.description, `tags.${id}.description`, { min: 1, max: 200, pattern: /^[ \w.,:]+$/ });
    }
  }
}

const TOKEN_KEYS = new Set(["chainId", "address", "decimals", "name", "symbol", "logoURI", "tags", "extensions"]);
const tokens = Array.isArray(list.tokens) ? list.tokens : [];
if (!Array.isArray(list.tokens)) fail("tokens must be an array");
if (tokens.length !== 29) fail(`expected exactly 29 tokens, found ${tokens.length}`);

const seenAddresses = new Map();
const seenSymbols = new Map();
let duplicates = 0;
tokens.forEach((t, i) => {
  const label = `tokens[${i}]${t && t.symbol ? ` (${t.symbol})` : ""}`;
  if (!t || typeof t !== "object") return fail(`${label} must be an object`);
  for (const key of Object.keys(t)) {
    if (!TOKEN_KEYS.has(key)) fail(`${label} has unknown property "${key}"`);
  }
  for (const key of ["chainId", "address", "decimals", "name", "symbol"]) {
    if (!(key in t)) fail(`${label} missing required property "${key}"`);
  }
  if (!isInt(t.chainId) || t.chainId !== 196) fail(`${label} chainId must be 196, got ${t.chainId}`);
  if (typeof t.address !== "string" || !ADDRESS_RE.test(t.address)) {
    fail(`${label} address "${t.address}" is not 0x + 40 hex chars`);
  } else {
    const checksum = toChecksumAddress(t.address);
    if (checksum !== t.address) fail(`${label} address ${t.address} is not EIP-55 checksummed (expected ${checksum})`);
    const lower = t.address.toLowerCase();
    if (seenAddresses.has(lower)) {
      duplicates++;
      fail(`${label} duplicate address ${t.address} (also ${seenAddresses.get(lower)})`);
    } else {
      seenAddresses.set(lower, label);
    }
  }
  if (!isInt(t.decimals) || t.decimals < 0 || t.decimals > 255) fail(`${label} decimals ${t.decimals} invalid`);
  if (typeof t.name !== "string" || t.name.length > 60 || (t.name !== "" && !/^[ \S+]+$/.test(t.name))) {
    fail(`${label} name "${t.name}" invalid`);
  }
  if (typeof t.symbol !== "string" || t.symbol.length > 20 || (t.symbol !== "" && !/^\S+$/.test(t.symbol))) {
    fail(`${label} symbol "${t.symbol}" invalid`);
  } else if (seenSymbols.has(t.symbol)) {
    duplicates++;
    fail(`${label} duplicate symbol ${t.symbol}`);
  } else {
    seenSymbols.set(t.symbol, label);
  }
  if (t.tags !== undefined) {
    if (!Array.isArray(t.tags)) fail(`${label} tags must be an array`);
    else {
      if (t.tags.length > 10) fail(`${label} has more than 10 tags`);
      for (const tag of t.tags) {
        if (!definedTags.has(tag)) fail(`${label} references undefined tag "${tag}"`);
      }
    }
  }
});

// ------------------------------------------- Parity with web/lib/quotes.ts
function parseWebQuotes() {
  const src = fs.readFileSync(path.join(repoRoot, "web/lib/quotes.ts"), "utf8");
  const consts = new Map();
  for (const m of src.matchAll(/const (\w+) = "(0x[0-9a-fA-F]{40})" as const;/g)) consts.set(m[1], m[2]);
  const start = src.indexOf("export const QUOTE_ASSETS");
  const end = src.indexOf("export const TAX_PRESETS");
  if (start < 0 || end < 0) throw new Error("Could not locate QUOTE_ASSETS in web/lib/quotes.ts");
  const body = src.slice(start, end);
  const found = [];
  const explicit =
    /\{\s*id: "([^"]+)",\s*symbol: "([^"]+)",\s*name: "([^"]+)",\s*address: (\w+|"0x[0-9a-fA-F]{40}"),\s*decimals: (\d+),/g;
  for (const m of body.matchAll(explicit)) {
    const raw = m[4];
    const address = raw.startsWith('"') ? raw.slice(1, -1) : consts.get(raw);
    if (!address) throw new Error(`Unresolved address constant ${raw} for ${m[2]}`);
    found.push({ index: m.index, symbol: m[2], name: m[3], address, decimals: Number(m[5]) });
  }
  for (const m of body.matchAll(/stock\("([^"]+)", "([^"]+)", "(0x[0-9a-fA-F]{40})"/g)) {
    found.push({ index: m.index, symbol: m[1], name: `${m[2]} xStock`, address: m[3], decimals: 18 });
  }
  return found.sort((a, b) => a.index - b.index);
}

let webQuotes = [];
try {
  webQuotes = parseWebQuotes();
} catch (err) {
  fail(err.message);
}
if (webQuotes.length !== 29) fail(`web/lib/quotes.ts parsed ${webQuotes.length} quote assets, expected 29`);

const bySymbol = new Map(tokens.map((t) => [t.symbol, t]));
for (const q of webQuotes) {
  const t = bySymbol.get(q.symbol);
  if (!t) {
    fail(`quote ${q.symbol} from web/lib/quotes.ts is missing from the token list`);
    continue;
  }
  if (t.address !== q.address) fail(`${q.symbol} address ${t.address} differs from web/lib/quotes.ts ${q.address}`);
  if (t.decimals !== q.decimals) fail(`${q.symbol} decimals ${t.decimals} differ from web/lib/quotes.ts ${q.decimals}`);
  if (t.name !== q.name) fail(`${q.symbol} name "${t.name}" differs from web/lib/quotes.ts "${q.name}"`);
}
const webSymbols = new Set(webQuotes.map((q) => q.symbol));
for (const t of tokens) {
  if (!webSymbols.has(t.symbol)) fail(`token list symbol ${t.symbol} is not in web/lib/quotes.ts`);
}

// --------------------------------- Parity with deployments/xlayer-196-quotes.json
try {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "deployments/xlayer-196-quotes.json"), "utf8"));
  if (manifest.chainId !== 196) fail(`deployments/xlayer-196-quotes.json chainId is ${manifest.chainId}`);
  if (manifest.quotes.length !== 29) fail(`deployments/xlayer-196-quotes.json has ${manifest.quotes.length} quotes`);
  const manifestByAddr = new Map(manifest.quotes.map((q) => [q.address.toLowerCase(), q]));
  for (const t of tokens) {
    const q = manifestByAddr.get(String(t.address).toLowerCase());
    if (!q) {
      fail(`${t.symbol} ${t.address} is not in deployments/xlayer-196-quotes.json`);
      continue;
    }
    if (q.address !== t.address) fail(`${t.symbol} checksum differs from manifest: ${t.address} vs ${q.address}`);
    if (q.decimals !== t.decimals) fail(`${t.symbol} decimals ${t.decimals} differ from manifest ${q.decimals}`);
    if (q.symbol !== t.symbol) fail(`${t.address} symbol ${t.symbol} differs from manifest ${q.symbol}`);
  }
} catch (err) {
  fail(`deployments/xlayer-196-quotes.json check failed: ${err.message}`);
}

if (errors.length) {
  console.error(`Token list validation FAILED with ${errors.length} error(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  `Token list validation passed: ${tokens.length} tokens on chainId 196, ${duplicates} duplicates, ` +
    `all addresses EIP-55 checksummed, schema-valid, and in parity with web/lib/quotes.ts and deployments/xlayer-196-quotes.json.`,
);
