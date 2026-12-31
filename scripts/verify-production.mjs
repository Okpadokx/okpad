#!/usr/bin/env node
/**
 * OKPad production verification suite.
 *
 * Validates the live site (default https://okpad.family) end to end after a deployment:
 *   - page routes return HTTP 200
 *   - /api/snapshot returns a token array without hidden test tokens (an empty public list is
 *     allowed), 29 quote pairs, plain-decimal USD prices
 *   - /api/token/<address>/market returns candles, trades, holders
 *   - /api/rpc rejects oversized eth_getLogs ranges and oversized bodies
 *   - /api/comments rejects a forged wallet signature
 *   - /api/og/token/<address> returns a PNG share card
 *   - rendered HTML has no status dots, no pulse/ping animation classes, no scientific notation in prices
 *   - optional --playwright: desktop + mobile rendering, console errors, horizontal overflow
 *
 * Zero runtime dependencies for the HTTP/API suite (native Node 20+ fetch).
 * Read-only: every request is a GET, or a POST that the server is expected to reject.
 *
 * Usage:
 *   node scripts/verify-production.mjs [--url https://okpad.family] [--mode baseline|v14|auto] [--v14] [--playwright] [--json]
 *
 * Exit code 0 = every required check passed, 1 = at least one required check failed, 2 = bad arguments.
 */

const DEFAULT_URL = "https://okpad.family";
const TOKEN = "0x43D04e777669482C51401BF3305a585F4839e4a0";
const FACTORY = "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe";
const SEL_ALLOWED_QUOTE_COUNT = "0x5a78a4ff";
const EXPECTED_QUOTES = 29;
// Internal pre-launch verification tokens are hidden from the public site (see
// HIDDEN_EXPLORE_TOKENS in web/lib/config.ts): they are filtered out of /api/snapshot, and
// their market API and comments return 404 "Token not found". While every launch on
// mainnet is one of these, the public token list is legitimately empty.
const HIDDEN_TEST_TOKENS = new Set(
  [
    "0x345a50c1178ccc90a9f484f56b153f0651c5b0d0", // V13STD
    "0x76e11840be7d1afa94e8cf9a11f868402e989cab", // V13DIV
    "0x43d04e777669482c51401bf3305a585f4839e4a0", // V14STD
    "0xfaed1318beda95c48cb07b64d9c3bb84dec51777", // V14TSTD
    "0xc79b8adb41873935cf4bd37edef933c6e32b437e", // V14TDIV
    "0x3e548e0dad82fb54a339095b9bc0600cbba0a550", // V14TTAX
    "0xe18e7d6b3f0b981dc5640f6171a7f51915199320", // V12TEST
    "0x3cb07ddfd7356b0bd32341f3d44b5a3a43ef54c8", // V12DIV
    "0xf23b54765beb6cf53ce9d58d7e2a4e3e0eb0d723", // V15USD
    "0x1c3bc7a3557321b1a1b154ac811610e21cb86be1", // V15DIV
    "0x9b3a9c20c583b1f050088fa073cbb634a507badc", // V15TAX
    "0xacdcc4d2c682b4911f46526618006e9444bee007", // TSTA (V1.5 live site test "Test A")
    "0x9a8bf712ceb556c6c3ac65584fc2cd4d6b85026c", // TSTB (V1.5 live site test "Test B")
    "0xf87c26940d4586cb428b309cad3889073f04fd57", // TSTC (V1.5 live site test "Test C")
    "0x312e716655f55c00b38c32d19da0e68dc368c527", // TSTD (V1.5 live site test "Test D")
    "0x1ed94b541fd8fa7be0b2cd32a9c4c7768e8f5bbe", // TSTE (V1.5 live site test "Test E")
    "0x2f3707deff5dda67120a92b8c55be04aea97f42a", // TSTF (V1.5 live site test "Test F")
    "0x8041fa07a8aa5f2d8f45daacf7bad5c31c812f6a", // TSTG (V1.5 live site test "Test G")
    "0xbcf3d8dbdaa5088778a7b6a80babdece3b34395a", // TSTH (V1.5 live site test "Test H")
    "0x4d8224ac4d138f11b22c8fce2672e59a1981a924", // V16USD (V1.6 live E2E erc20_usdc_quote)
    "0x96ae336a6db2548d24e7855b9ce5ec0546b54a69", // V16DIV (V1.6 live E2E holder_dividend_auto_okb)
    "0xd365f16cc68c2c877399b7efaf37bcc92a887e75", // V16TAX (V1.6 live E2E taxed_okb)
  ].map((a) => a.toLowerCase()),
);
const IMPERSONATION_TOKENS = new Set(["0xa8bf4f24a2462eea648c24f2dd6c371585bb0000"]);
const isImpersonationSnapshotToken = (t) => {
  if (IMPERSONATION_TOKENS.has(String(t?.address ?? "").trim().toLowerCase())) return true;
  const brand = (v) => String(v ?? "").normalize("NFKC").toLowerCase().replace(/[0]/g, "o").replace(/[4@]/g, "a").replace(/[^a-z0-9]/g, "");
  if (brand(t?.name).includes("okpad") || brand(t?.symbol).includes("okpad")) return true;
  try {
    const meta = JSON.parse(t?.metadataURI ?? "");
    const links = [meta?.twitter, meta?.website].map((v) => String(v ?? "").toLowerCase());
    return links.some((l) => /(^|\/\/|\.|@)okpad\.family(\/|$)/.test(l) || /(x|twitter)\.com\/okpadfamily(\/|$|\?)/.test(l) || l.replace(/^@/, "") === "okpadfamily");
  } catch {
    return false;
  }
};
const isHiddenTestToken = (address) => typeof address === "string" && HIDDEN_TEST_TOKENS.has(address.trim().toLowerCase());
// A well-formed address that is not a hidden test token, used to probe the comments API
// when no public token is listed (the forged signature is rejected before any token lookup).
const NON_HIDDEN_PROBE_TOKEN = "0x000000000000000000000000000000000000dEaD";

/** First publicly listed token address in the snapshot, or null when none is listed. */
function firstPublicToken(snapshot) {
  const tokens = Array.isArray(snapshot?.tokens) ? snapshot.tokens : [];
  // Impersonation tokens stay in /api/snapshot so aggregate stats include them, but they are not
  // publicly listed and their market API and comments return 404, so they are not probe targets.
  const hit = tokens.find(
    (t) => typeof t?.address === "string" && /^0x[0-9a-fA-F]{40}$/.test(t.address) && !isHiddenTestToken(t.address) && !isImpersonationSnapshotToken(t),
  );
  return hit ? hit.address : null;
}
const USER_AGENT = "okpad-production-verify/1.0";
const REQUEST_TIMEOUT_MS = 25_000;
const RETRIES = 2;

const BASE_ROUTES = ["/", "/docs", "/leaderboard", "/profile", `/token/${TOKEN}`];
const V14_ROUTES = ["/referrals"];

// ---------------------------------------------------------------- args

function parseArgs(argv) {
  const opts = { url: DEFAULT_URL, mode: "v14", v14Flag: false, playwright: false, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Missing value for ${arg}`);
      return v;
    };
    if (arg === "--url") opts.url = next();
    else if (arg.startsWith("--url=")) opts.url = arg.slice(6);
    else if (arg === "--mode") opts.mode = next();
    else if (arg.startsWith("--mode=")) opts.mode = arg.slice(7);
    else if (arg === "--v14") opts.v14Flag = true;
    else if (arg === "--playwright") opts.playwright = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!["baseline", "v14", "auto"].includes(opts.mode)) {
    throw new Error(`--mode must be baseline, v14, or auto (got "${opts.mode}")`);
  }
  let parsed;
  try {
    parsed = new URL(opts.url);
  } catch {
    throw new Error(`Invalid --url: ${opts.url}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("--url must be http(s)");
  opts.url = opts.url.replace(/\/+$/, "");
  return opts;
}

const HELP = `OKPad production verification suite

Usage:
  node scripts/verify-production.mjs [options]

Options:
  --url <url>        Target site (default ${DEFAULT_URL})
  --mode <mode>      v14 (default): every check, including v1.4 features, is required
                     baseline: checks for the current live v1.3.0 release are required;
                               v1.4-only features are reported as PENDING when absent
                     auto: detect v1.4 from the live site (v14 if detected, otherwise baseline)
  --v14              Also require /referrals (in baseline mode)
  --playwright       Also render pages in headless Chromium at 1280x800 and 390x844
                     (needs the optional "playwright" package and a Chromium install)
  --json             Print the results as JSON instead of a table
  -h, --help         Show this help

Exit codes: 0 all required checks passed, 1 a required check failed, 2 bad arguments.
`;

// ---------------------------------------------------------------- http

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, init = {}, { retries = RETRIES } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        ...init,
        headers: { "user-agent": USER_AGENT, ...(init.headers || {}) },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      // Retry only transient upstream failures, never the status codes under test (400/401/404/413).
      if ([502, 503, 504].includes(res.status) && attempt < retries) {
        await res.arrayBuffer().catch(() => {});
        await sleep(1500 * (attempt + 1));
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      return { status: res.status, headers: res.headers, buf, text: buf.toString("utf8") };
    } catch (err) {
      lastError = err;
      if (attempt < retries) await sleep(1500 * (attempt + 1));
    }
  }
  throw new Error(`request failed: ${lastError?.cause?.code || lastError?.name || lastError?.message || lastError}`);
}

function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: undefined };
  }
}

// ---------------------------------------------------------------- results

const results = [];
/**
 * scope: "base" (required in every mode) or "v14" (required only when v1.4 is expected).
 * A "v14" check that fails while v1.4 is not expected is reported as PENDING.
 */
function record(group, name, scope, ok, detail) {
  results.push({ group, name, scope, ok: Boolean(ok), detail: detail ?? "" });
}

// ---------------------------------------------------------------- helpers

const SCI_RE = /(^|[^0-9a-zA-Z_.])\d+(?:\.\d+)?[eE][+-]?\d+/;
const PLAIN_DECIMAL_RE = /^\d+(?:\.\d+)?$/;

function isPlainPositiveDecimal(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  if (typeof value !== "string") return false;
  return PLAIN_DECIMAL_RE.test(value) && Number(value) > 0;
}

function decodeHtmlEntities(s) {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Visible text of an HTML document: scripts/styles removed, tags stripped, comments removed. */
function visibleText(html) {
  return decodeHtmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<[^>]+>/g, " "),
  ).replace(/\s+/g, " ");
}

function countOccurrences(haystack, needle) {
  let n = 0;
  let i = 0;
  while ((i = haystack.indexOf(needle, i)) !== -1) {
    n++;
    i += needle.length;
  }
  return n;
}

/** Scientific-notation numbers in visible text, ignoring hex-looking words. */
function findScientificNotation(text) {
  const hits = [];
  const re = /(^|[^0-9a-zA-Z_.])(\d+(?:\.\d+)?[eE][+-]?\d+)(?![0-9a-zA-Z_])/g;
  let m;
  while ((m = re.exec(text))) hits.push(m[2]);
  return hits;
}

// ---------------------------------------------------------------- checks

async function fetchPages(base, routes) {
  const pages = {};
  for (const route of routes) {
    try {
      pages[route] = await request(base + route, { headers: { accept: "text/html" } });
    } catch (err) {
      pages[route] = { error: err.message };
    }
  }
  return pages;
}

function checkRoutes(pages, routes, scope) {
  for (const route of routes) {
    const p = pages[route];
    if (!p || p.error) {
      record("Routes", `GET ${route}`, scope, false, p?.error || "no response");
      continue;
    }
    const ct = p.headers.get("content-type") || "";
    const ok = p.status === 200 && ct.includes("text/html") && p.buf.length > 500;
    record("Routes", `GET ${route}`, scope, ok, `HTTP ${p.status}, ${ct.split(";")[0] || "no content-type"}, ${p.buf.length} bytes`);
  }
}

async function readAllowedQuoteCountOnChain(base) {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "eth_call",
    params: [{ to: FACTORY, data: SEL_ALLOWED_QUOTE_COUNT }, "latest"],
  });
  const res = await request(`${base}/api/rpc?chain=mainnet`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  const j = parseJson(res.text);
  const result = j.ok ? j.value?.result : undefined;
  if (res.status !== 200 || typeof result !== "string" || !/^0x[0-9a-fA-F]+$/.test(result)) {
    throw new Error(`allowedQuoteCount() read failed (HTTP ${res.status})`);
  }
  return Number(BigInt(result));
}

async function checkSnapshot(base, homeHtml) {
  let res;
  try {
    res = await request(`${base}/api/snapshot?chain=mainnet`, { headers: { accept: "application/json" } });
  } catch (err) {
    record("Snapshot API", "GET /api/snapshot?chain=mainnet", "base", false, err.message);
    return { snapshot: null };
  }
  const ct = res.headers.get("content-type") || "";
  const j = parseJson(res.text);
  const okTop = res.status === 200 && ct.includes("application/json") && j.ok && j.value && typeof j.value === "object";
  record("Snapshot API", "GET /api/snapshot?chain=mainnet", "base", okTop, `HTTP ${res.status}, ${ct.split(";")[0] || "no content-type"}`);
  if (!okTop) return { snapshot: null };
  const snap = j.value;

  const tokens = Array.isArray(snap.tokens) ? snap.tokens : null;
  // An empty public list is valid (every launch so far may be a hidden test token), but
  // tokens must be an array and must never expose a hidden test token.
  const leaked = tokens ? tokens.filter((t) => isHiddenTestToken(t?.address)).map((t) => t.address) : [];
  record(
    "Snapshot API",
    "tokens is an array with no hidden test tokens",
    "base",
    tokens !== null && leaked.length === 0,
    !tokens ? "tokens is not an array" : leaked.length ? `hidden test token(s) listed: ${leaked.join(", ")}` : `tokens.length = ${tokens.length}${tokens.length === 0 ? " (no public tokens listed)" : ""}`,
  );

  // Quote pairs: use snapshot.quotes when the API exposes it; otherwise read the factory's
  // allowedQuoteCount() through the site's own read-only RPC proxy and cross-check the homepage.
  if (Array.isArray(snap.quotes)) {
    record("Snapshot API", `quotes.length === ${EXPECTED_QUOTES}`, "base", snap.quotes.length === EXPECTED_QUOTES, `snapshot.quotes.length = ${snap.quotes.length}`);
  } else {
    let detail = "";
    let ok = false;
    try {
      const onchain = await readAllowedQuoteCountOnChain(base);
      detail = `snapshot has no quotes[]; factory allowedQuoteCount() = ${onchain}`;
      ok = onchain === EXPECTED_QUOTES;
    } catch (err) {
      detail = `snapshot has no quotes[]; ${err.message}`;
    }
    if (homeHtml) {
      const m = visibleText(homeHtml).match(/Quote Pairs\s+(\d+)/);
      if (m) {
        detail += `, homepage "Quote Pairs" = ${m[1]}`;
        ok = ok && Number(m[1]) === EXPECTED_QUOTES;
      }
    }
    record("Snapshot API", `quote pairs === ${EXPECTED_QUOTES}`, "base", ok, detail);
  }

  if (tokens) {
    const bad = [];
    for (const t of tokens) {
      for (const field of ["priceUsd", "marketCapUsd", "quoteUsd"]) {
        if (!isPlainPositiveDecimal(t?.[field])) bad.push(`${t?.symbol || t?.address}.${field}=${JSON.stringify(t?.[field])}`);
      }
    }
    record("Snapshot API", "real USD prices (priceUsd, marketCapUsd, quoteUsd > 0)", "base", bad.length === 0, bad.length ? bad.slice(0, 4).join("; ") : `${tokens.length} tokens priced`);

    const sciFields = [];
    for (const t of tokens) {
      for (const [k, v] of Object.entries(t || {})) {
        if (typeof v === "string" && /usd|price|volume|marketcap/i.test(k) && /[eE][+-]?\d/.test(v) && /\d[eE][+-]?\d/.test(v)) sciFields.push(`${t.symbol}.${k}=${v}`);
        if (typeof v === "number" && /usd|price|volume|marketcap/i.test(k) && /e/i.test(String(v))) sciFields.push(`${t.symbol}.${k}=${String(v)}`);
      }
    }
    const rawSci = (res.text.match(/"(?:priceUsd|marketCapUsd|quoteUsd|volume24hUsd|price)"\s*:\s*"?\d+(?:\.\d+)?[eE][+-]?\d+/g) || []);
    record("Snapshot API", "no scientific notation in price strings", "base", sciFields.length === 0 && rawSci.length === 0, sciFields.length || rawSci.length ? [...sciFields, ...rawSci].slice(0, 4).join("; ") : "all price fields are plain decimals");

    const withVol = tokens.filter((t) => t && Object.prototype.hasOwnProperty.call(t, "volume24hUsd"));
    if (tokens.length === 0) {
      record("Snapshot API", "volume24hUsd present", "v14", true, "no public tokens listed; nothing to check");
    } else if (withVol.length === 0) {
      record("Snapshot API", "volume24hUsd present", "v14", false, "volume24hUsd not in snapshot (volumeOkb is " + JSON.stringify(tokens[0]?.volumeOkb) + ")");
    } else {
      const badVol = withVol.filter((t) => {
        const v = t.volume24hUsd;
        if (typeof v === "number") return !Number.isFinite(v) || v < 0;
        return typeof v !== "string" || !/^\d+(?:\.\d+)?$/.test(v);
      });
      const nonZero = withVol.filter((t) => Number(t.volume24hUsd) > 0).length;
      record(
        "Snapshot API",
        "volume24hUsd present",
        "v14",
        withVol.length === tokens.length && badVol.length === 0,
        `${withVol.length}/${tokens.length} tokens carry volume24hUsd, ${nonZero} non-zero` + (badVol.length ? `, ${badVol.length} invalid` : ""),
      );
    }
  }
  return { snapshot: snap };
}

async function probeExists(base, path, init) {
  try {
    const res = await request(base + path, init, { retries: 1 });
    return res;
  } catch (err) {
    return { error: err.message };
  }
}

async function checkMarket(base, snapshot) {
  const publicToken = firstPublicToken(snapshot);
  if (!publicToken) return checkMarketWithoutPublicToken(base);
  const path = `/api/token/${publicToken}/market?chain=mainnet&timeframe=1h`;
  const res = await probeExists(base, path, { headers: { accept: "application/json" } });
  if (res.error) {
    record("Market API", "GET market?chain=mainnet&timeframe=1h", "v14", false, res.error);
    return { present: false };
  }
  const ct = res.headers.get("content-type") || "";
  const j = parseJson(res.text);
  if (res.status === 404) {
    record("Market API", "GET market?chain=mainnet&timeframe=1h", "v14", false, "HTTP 404 (endpoint not deployed)");
    return { present: false };
  }
  const okStatus = res.status === 200 && ct.includes("application/json") && j.ok;
  record("Market API", "GET market?chain=mainnet&timeframe=1h", "v14", okStatus, `HTTP ${res.status}, ${ct.split(";")[0] || "no content-type"}`);
  if (!okStatus) return { present: true };
  const m = j.value;
  const shape = {
    ohlcv: Array.isArray(m.ohlcv),
    trades: Array.isArray(m.trades),
    holders: Array.isArray(m.holders),
    top10Pct: typeof m.top10Pct === "number" && Number.isFinite(m.top10Pct),
  };
  const missing = Object.entries(shape).filter(([, v]) => !v).map(([k]) => k);
  record("Market API", "shape: ohlcv[], trades[], holders[], top10Pct", "v14", missing.length === 0, missing.length ? `invalid/missing: ${missing.join(", ")}` : `ohlcv=${m.ohlcv.length}, trades=${m.trades.length}, holders=${m.holders.length}, top10Pct=${m.top10Pct}`);

  if (shape.ohlcv) {
    const badCandles = m.ohlcv.filter((c) => !c || !["open", "high", "low", "close"].every((k) => Number.isFinite(Number(c[k]))) || !Number.isFinite(Number(c.timestamp)));
    record("Market API", "ohlcv candles well formed and non-empty", "v14", m.ohlcv.length > 0 && badCandles.length === 0, `${m.ohlcv.length} candles, ${badCandles.length} malformed`);
  }
  if (shape.trades) {
    record("Market API", "trades non-empty", "v14", m.trades.length > 0, `${m.trades.length} trades`);
  }
  if (shape.holders) {
    const badHolders = m.holders.filter((h) => !h || !/^0x[0-9a-fA-F]{40}$/.test(String(h.address)) || !Number.isFinite(Number(h.pct)));
    record("Market API", "holders non-empty and well formed", "v14", m.holders.length > 0 && badHolders.length === 0, `${m.holders.length} holders, ${badHolders.length} malformed`);
  }
  if (shape.top10Pct) {
    record("Market API", "top10Pct within 0..100", "v14", m.top10Pct >= 0 && m.top10Pct <= 100.0001, `top10Pct = ${m.top10Pct}`);
  }
  const sci = findScientificNotation(JSON.stringify(m).replace(/"(?:txHash|address|trader|pool|token)":"0x[0-9a-fA-F]+"/g, ""));
  record("Market API", "no scientific notation in market payload", "v14", sci.length === 0, sci.length ? sci.slice(0, 4).join(", ") : "clean");
  return { present: true };
}

/**
 * No public token is listed, so the per-token market payload cannot be inspected.
 * Still prove the market route is deployed (an invalid address gets the route's own JSON 400,
 * while a missing route returns the HTML 404 page) and that hidden test tokens stay hidden.
 */
async function checkMarketWithoutPublicToken(base) {
  const invalid = await probeExists(base, `/api/token/not-an-address/market?chain=mainnet&timeframe=1h`, { headers: { accept: "application/json" } });
  const ij = invalid.error ? { ok: false } : parseJson(invalid.text);
  const deployed = !invalid.error && invalid.status === 400 && (invalid.headers.get("content-type") || "").includes("application/json") && ij.ok && ij.value?.error === "Invalid address";
  record("Market API", "market route deployed (invalid address rejected with JSON 400)", "v14", deployed, invalid.error || `HTTP ${invalid.status}, ${(invalid.headers.get("content-type") || "no content-type").split(";")[0]}${ij.ok && ij.value?.error ? `, ${ij.value.error}` : ""}`);

  const hidden = await probeExists(base, `/api/token/${TOKEN}/market?chain=mainnet&timeframe=1h`, { headers: { accept: "application/json" } });
  const hj = hidden.error ? { ok: false } : parseJson(hidden.text);
  const hiddenCt = hidden.error ? "" : hidden.headers.get("content-type") || "";
  let ok;
  let detail;
  if (!isHiddenTestToken(TOKEN)) {
    ok = false;
    detail = `${TOKEN} is not a hidden test token and is not publicly listed`;
  } else if (hidden.error) {
    ok = false;
    detail = hidden.error;
  } else {
    ok = hidden.status === 404 && hiddenCt.includes("application/json") && hj.ok && hj.value?.error === "Token not found";
    detail = `no public tokens listed; hidden test token ${TOKEN} -> HTTP ${hidden.status}${hj.ok && hj.value?.error ? `, ${hj.value.error}` : ""} (expected 404 JSON "Token not found")`;
  }
  record("Market API", "hidden test token not served by market API", "v14", ok, detail);
  return { present: deployed };
}

async function checkRpcSecurity(base) {
  const url = `${base}/api/rpc?chain=mainnet`;
  const post = (body) =>
    probeExists(base, `/api/rpc?chain=mainnet`, { method: "POST", headers: { "content-type": "application/json" }, body });

  // Sanity: the proxy answers a harmless read.
  const ping = await post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }));
  const pingJson = ping.error ? { ok: false } : parseJson(ping.text);
  record("Security", "POST /api/rpc eth_blockNumber works", "base", !ping.error && ping.status === 200 && pingJson.ok && typeof pingJson.value?.result === "string", ping.error || `HTTP ${ping.status}, block ${pingJson.value?.result ? Number(BigInt(pingJson.value.result)) : "?"}`);

  // eth_getLogs spanning > 100 blocks must be rejected with HTTP 400.
  const head = pingJson.ok && typeof pingJson.value?.result === "string" ? Number(BigInt(pingJson.value.result)) : null;
  const from = head ? head - 5000 : 1;
  const to = head ? head : 1_000_000;
  const logs = await post(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "eth_getLogs", params: [{ fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16) }] }));
  if (logs.error) record("Security", "POST /api/rpc eth_getLogs span > 100 blocks rejected", "base", false, logs.error);
  else {
    const lj = parseJson(logs.text);
    const msg = lj.ok ? lj.value?.error?.message || lj.value?.error || "" : "";
    record("Security", "POST /api/rpc eth_getLogs span > 100 blocks rejected", "base", logs.status === 400, `HTTP ${logs.status}${msg ? `, ${typeof msg === "string" ? msg : JSON.stringify(msg)}` : ""}`);
  }

  // Body > 100 KB must be rejected with HTTP 413.
  const big = JSON.stringify({ jsonrpc: "2.0", id: 3, method: "eth_blockNumber", params: [], padding: "x".repeat(110_000) });
  const over = await post(big);
  record("Security", "POST /api/rpc body > 100KB rejected", "base", !over.error && over.status === 413, over.error || `HTTP ${over.status} for ${Buffer.byteLength(big)} byte body`);
  void url;
}

async function checkCommentsSecurity(base, snapshot) {
  const commentToken = firstPublicToken(snapshot) || (isHiddenTestToken(TOKEN) ? NON_HIDDEN_PROBE_TOKEN : TOKEN);
  const forged = {
    tokenAddress: commentToken,
    author: "0x000000000000000000000000000000000000dEaD",
    body: "okpad production verification probe (forged signature, must be rejected)",
    timestamp: Date.now(),
    nonce: "verify-" + Math.random().toString(36).slice(2, 12),
    signature: "0x" + "11".repeat(65),
  };
  const res = await probeExists(base, "/api/comments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(forged),
  });
  if (res.error) {
    record("Security", "POST /api/comments forged signature rejected", "v14", false, res.error);
    return { present: false };
  }
  const ct = res.headers.get("content-type") || "";
  if (res.status === 404 && !ct.includes("application/json")) {
    record("Security", "POST /api/comments forged signature rejected", "v14", false, "HTTP 404 (endpoint not deployed)");
    return { present: false };
  }
  const j = parseJson(res.text);
  const errMsg = j.ok && j.value?.error ? String(j.value.error) : "";
  record("Security", "POST /api/comments forged signature rejected", "v14", res.status === 400 || res.status === 401, `token ${commentToken}, HTTP ${res.status}${errMsg ? `, ${errMsg}` : ""}`);
  return { present: true };
}

async function checkOgImage(base) {
  const res = await probeExists(base, `/api/og/token/${TOKEN}`);
  if (res.error) {
    record("Security", "GET /api/og/token/<address> returns PNG", "v14", false, res.error);
    return { present: false };
  }
  if (res.status === 404) {
    record("Security", "GET /api/og/token/<address> returns PNG", "v14", false, "HTTP 404 (endpoint not deployed)");
    return { present: false };
  }
  const ct = res.headers.get("content-type") || "";
  const pngMagic = res.buf.length > 8 && res.buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  record("Security", "GET /api/og/token/<address> returns PNG", "v14", res.status === 200 && ct.includes("image/png") && pngMagic, `HTTP ${res.status}, ${ct.split(";")[0] || "no content-type"}, ${res.buf.length} bytes${pngMagic ? ", PNG signature ok" : ", PNG signature missing"}`);
  return { present: true };
}

function checkHtmlHygiene(pages, routes) {
  for (const route of routes) {
    const p = pages[route];
    if (!p || p.error || p.status !== 200) {
      record("UI hygiene", `HTML hygiene ${route}`, "base", false, "page unavailable");
      continue;
    }
    const html = p.text;
    const text = visibleText(html);
    const dots = countOccurrences(html, "\u25CF");
    const pulse = countOccurrences(html, "animate-pulse");
    const ping = countOccurrences(html, "animate-ping");
    const sci = findScientificNotation(text);
    const problems = [];
    if (dots) problems.push(`${dots} status dot(s) U+25CF`);
    if (pulse) problems.push(`${pulse} animate-pulse`);
    if (ping) problems.push(`${ping} animate-ping`);
    if (sci.length) problems.push(`scientific notation: ${sci.slice(0, 3).join(", ")}`);
    record("UI hygiene", `HTML hygiene ${route}`, "base", problems.length === 0, problems.length ? problems.join("; ") : "0 dots, 0 animate-pulse, 0 animate-ping, 0 scientific notation");
  }
}

// ---------------------------------------------------------------- playwright (optional)

async function loadPlaywright() {
  const errors = [];
  for (const spec of ["playwright", "playwright-core"]) {
    try {
      return await import(spec);
    } catch (err) {
      errors.push(`${spec}: ${err.code || err.message}`);
    }
  }
  // Fall back to a local web/ install if the repo has one.
  try {
    const { createRequire } = await import("node:module");
    const path = await import("node:path");
    const req = createRequire(path.join(process.cwd(), "web", "package.json"));
    return req("playwright");
  } catch (err) {
    errors.push(`web/node_modules: ${err.code || err.message}`);
  }
  throw new Error(`Playwright not available (${errors.join("; ")}). Install with: npm i -D playwright && npx playwright install chromium`);
}

async function launchChromium(pw) {
  try {
    return await pw.chromium.launch({ headless: true });
  } catch (first) {
    try {
      return await pw.chromium.launch({ headless: true, channel: "chrome" });
    } catch {
      throw first;
    }
  }
}

async function checkPlaywright(base, routes) {
  let pw;
  let browser;
  try {
    pw = await loadPlaywright();
    browser = await launchChromium(pw);
  } catch (err) {
    record("Playwright", "launch headless Chromium", "base", false, String(err.message).split("\n")[0]);
    return;
  }
  const viewports = [
    { label: "desktop 1280x800", width: 1280, height: 800 },
    { label: "mobile 390x844", width: 390, height: 844 },
  ];
  try {
    for (const vp of viewports) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.width < 500,
        hasTouch: vp.width < 500,
        deviceScaleFactor: vp.width < 500 ? 3 : 1,
      });
      for (const route of routes) {
        const page = await context.newPage();
        const consoleErrors = [];
        page.on("console", (msg) => {
          if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 160));
        });
        page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${String(err.message).slice(0, 160)}`));
        let detail = "";
        let ok = false;
        try {
          const resp = await page.goto(base + route, { waitUntil: "networkidle", timeout: 45_000 }).catch(async (err) => {
            if (/networkidle/i.test(String(err.message))) return page.goto(base + route, { waitUntil: "load", timeout: 45_000 });
            throw err;
          });
          await page.waitForTimeout(1500);
          const info = await page.evaluate(() => {
            const doc = document.documentElement;
            const body = document.body;
            const text = body ? body.innerText : "";
            const html = doc.outerHTML;
            const scrollWidth = Math.max(doc.scrollWidth, body ? body.scrollWidth : 0);
            const overflowing = [];
            if (scrollWidth > window.innerWidth + 1) {
              for (const el of Array.from(document.querySelectorAll("body *"))) {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.right > window.innerWidth + 1) {
                  overflowing.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.classList.length ? "." + Array.from(el.classList).slice(0, 2).join(".") : ""}`);
                  if (overflowing.length >= 3) break;
                }
              }
            }
            return {
              scrollWidth,
              innerWidth: window.innerWidth,
              overflowing,
              dots: (text.match(/\u25CF/g) || []).length,
              pulse: (html.match(/animate-pulse/g) || []).length,
              ping: (html.match(/animate-ping/g) || []).length,
              textLength: text.trim().length,
            };
          });
          const problems = [];
          if (!resp || resp.status() !== 200) problems.push(`HTTP ${resp ? resp.status() : "?"}`);
          if (info.textLength < 50) problems.push("page rendered (almost) empty");
          if (consoleErrors.length) problems.push(`${consoleErrors.length} console error(s): ${consoleErrors.slice(0, 2).join(" | ")}`);
          if (info.dots) problems.push(`${info.dots} status dot(s)`);
          if (info.pulse) problems.push(`${info.pulse} animate-pulse`);
          if (info.ping) problems.push(`${info.ping} animate-ping`);
          if (info.scrollWidth > info.innerWidth + 1) problems.push(`horizontal overflow ${info.scrollWidth}px > ${info.innerWidth}px${info.overflowing.length ? " (" + info.overflowing.join(", ") + ")" : ""}`);
          ok = problems.length === 0;
          detail = problems.length ? problems.join("; ") : `HTTP 200, 0 console errors, 0 dots, scrollWidth ${info.scrollWidth} <= ${info.innerWidth}`;
        } catch (err) {
          detail = String(err.message).split("\n")[0];
        }
        record("Playwright", `${vp.label} ${route}`, "base", ok, detail);
        await page.close();
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------- output

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

function clip(s, n) {
  s = String(s).replace(/\s+/g, " ");
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function printTable(rows) {
  const cols = [
    { key: "status", title: "STATUS", width: 8 },
    { key: "group", title: "GROUP", width: 12 },
    { key: "name", title: "CHECK", width: 52 },
    { key: "detail", title: "DETAIL", width: 90 },
  ];
  const line = "+" + cols.map((c) => "-".repeat(c.width + 2)).join("+") + "+";
  console.log(line);
  console.log("| " + cols.map((c) => pad(c.title, c.width)).join(" | ") + " |");
  console.log(line);
  let lastGroup = null;
  for (const r of rows) {
    if (lastGroup !== null && r.group !== lastGroup) console.log(line);
    lastGroup = r.group;
    console.log("| " + cols.map((c) => pad(clip(r[c.key], c.width), c.width)).join(" | ") + " |");
  }
  console.log(line);
}

// ---------------------------------------------------------------- main

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}\n`);
    console.error(HELP);
    process.exit(2);
  }
  if (opts.help) {
    console.log(HELP);
    process.exit(0);
  }
  const base = opts.url;
  const started = Date.now();

  // Fetch base pages first (also used for hygiene + quote cross-check).
  const pages = await fetchPages(base, [...BASE_ROUTES, ...V14_ROUTES]);

  // Detect v1.4: /referrals page or the market API answering 200.
  const referralsLive = pages["/referrals"]?.status === 200;
  // The market route answers an invalid address with its own JSON 400; a missing route is an HTML 404.
  const marketProbe = await probeExists(base, `/api/token/not-an-address/market?chain=mainnet&timeframe=1h`, { headers: { accept: "application/json" } });
  const marketLive = !marketProbe.error && marketProbe.status === 400 && (marketProbe.headers.get("content-type") || "").includes("application/json");
  const v14Detected = referralsLive || marketLive;

  let effectiveMode;
  if (opts.mode === "auto") effectiveMode = v14Detected ? "v14" : "baseline";
  else effectiveMode = opts.mode;
  const v14Required = effectiveMode === "v14";
  const referralsRequired = v14Required || opts.v14Flag;

  checkRoutes(pages, BASE_ROUTES, "base");
  checkRoutes(pages, V14_ROUTES, referralsRequired ? "base" : "v14");

  const home = pages["/"]?.status === 200 ? pages["/"].text : null;
  const { snapshot } = await checkSnapshot(base, home);
  const market = await checkMarket(base, snapshot);
  await checkRpcSecurity(base);
  const comments = await checkCommentsSecurity(base, snapshot);
  const og = await checkOgImage(base);

  const hygieneRoutes = [...BASE_ROUTES, ...(referralsLive ? V14_ROUTES : [])];
  checkHtmlHygiene(pages, hygieneRoutes);

  if (opts.playwright) await checkPlaywright(base, hygieneRoutes);

  // Classify.
  const rows = results.map((r) => {
    let status;
    if (r.ok) status = "PASS";
    else if (r.scope === "v14" && !v14Required) status = "PENDING";
    else status = "FAIL";
    return { ...r, status };
  });
  const passed = rows.filter((r) => r.status === "PASS").length;
  const pending = rows.filter((r) => r.status === "PENDING").length;
  const failed = rows.filter((r) => r.status === "FAIL").length;
  const exitCode = failed === 0 ? 0 : 1;
  const summary = {
    url: base,
    requestedMode: opts.mode,
    effectiveMode,
    v14Detected,
    v14Signals: { referralsPage: referralsLive, marketApi: marketLive, commentsApi: comments.present, ogImage: og.present, marketApiShapeChecked: market.present },
    totals: { checks: rows.length, passed, pending, failed },
    exitCode,
    durationMs: Date.now() - started,
    results: rows.map(({ group, name, scope, status, detail }) => ({ group, name, scope, status, detail })),
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`OKPad production verification — ${base}`);
    console.log(`Mode: ${opts.mode}${opts.mode === "auto" ? ` (effective: ${effectiveMode})` : ""}${opts.v14Flag ? " + --v14" : ""} | v1.4 detected on target: ${v14Detected ? "yes" : "no"} (/referrals ${referralsLive ? "200" : "not 200"}, market API ${marketLive ? "200" : "not 200"})`);
    console.log("");
    printTable(rows);
    console.log("");
    console.log(`Total: ${rows.length} | PASS: ${passed} | PENDING (v1.4 not live yet): ${pending} | FAIL: ${failed} | ${(summary.durationMs / 1000).toFixed(1)}s`);
    console.log(exitCode === 0 ? `RESULT: PASS${pending ? " (baseline; pending items are v1.4 features not deployed yet)" : ""}` : "RESULT: FAIL");
  }
  process.exit(exitCode);
}

main().catch((err) => {
  console.error("Unexpected error:", err);
  process.exit(1);
});
