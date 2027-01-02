#!/usr/bin/env node
/**
 * Read-only check that FeeRouter reports the official main token, buybacks can
 * route to it, and (when --site is set) the site shows that address.
 *
 * Never sends a transaction.
 *
 *   node scripts/launch-day/verify-main-token.mjs --rpc https://rpc.xlayer.tech --expect-unset
 *   node scripts/launch-day/verify-main-token.mjs --rpc https://rpc.xlayer.tech --token 0x... --site https://okpad.family
 *   node scripts/launch-day/verify-main-token.mjs --rpc http://127.0.0.1:18547 --token 0x... --owner 0x...
 */
import {
  CHAIN_ID,
  CONTRACTS,
  DEFAULT_RPC,
  DEFAULT_SITE,
  OWNER,
  WOKB,
  ZERO,
  buybackPathReady,
  ethCallResult,
  fetchText,
  hasFlag,
  isAddress,
  isContractRevert,
  option,
  readLaunchState,
  readTokenMeta,
  revertSelector,
  sameAddr,
  siteShowsToken,
} from "./lib.mjs";

const POKE_BUYBACK = "0xa0d0ebc0";
const MAIN_TOKEN_NOT_LOCKED = "0x19c48dd7";

const argv = process.argv.slice(2);
if (hasFlag(argv, "--help") || hasFlag(argv, "-h")) {
  console.log(`Read-only main-token check. Sends no transactions.

Usage:
  node scripts/launch-day/verify-main-token.mjs [--rpc URL] [--token ADDR] [--site URL] [--owner ADDR] [--expect-unset] [--json]

  --rpc URL         Chain RPC. Default: ${DEFAULT_RPC}
  --token ADDR      Expected main token. Required unless --expect-unset.
  --site URL        Also check the site HTML and /api/snapshot. Default: skip site.
  --owner ADDR      Expected owner. Default: the live owner. Fork rehearsals pass the keystore address.
  --expect-unset    Pass when mainToken is still the zero address and unlocked.
  --json            Print a JSON report.
`);
  process.exit(0);
}

const rpcUrl = option(argv, "--rpc", process.env.XLAYER_RPC_URL || DEFAULT_RPC);
const tokenArg = option(argv, "--token", process.env.MAIN_TOKEN_ADDRESS || "");
const siteArg = option(argv, "--site", "");
const expectUnset = hasFlag(argv, "--expect-unset");
const asJson = hasFlag(argv, "--json");
const siteUrl = siteArg === true ? DEFAULT_SITE : siteArg;
const ownerArg = option(argv, "--owner", OWNER);
if (!isAddress(ownerArg)) {
  console.error("--owner must be an address.");
  process.exit(2);
}

const checks = [];
function record(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail });
  if (!asJson) console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail}`);
}

function finish() {
  const failed = checks.filter((c) => !c.ok);
  if (asJson) console.log(JSON.stringify({ ok: failed.length === 0, checks }, null, 2));
  else console.log(failed.length === 0 ? "\nverify-main-token passed" : `\nverify-main-token failed (${failed.length})`);
  process.exit(failed.length === 0 ? 0 : 1);
}

if (!expectUnset && !isAddress(tokenArg)) {
  console.error("Pass --token 0x... or --expect-unset.");
  process.exit(2);
}

try {
  const state = await readLaunchState(rpcUrl);
  record("chain id", state.chainId === CHAIN_ID, `got ${state.chainId}, expected ${CHAIN_ID}`);
  record("FeeRouter owner", sameAddr(state.owner, ownerArg), state.owner);
  record("factory owner", sameAddr(state.factoryOwner, ownerArg), state.factoryOwner);
  record("wiring locked", state.wiringLocked === true, String(state.wiringLocked));
  record("factory WOKB", sameAddr(state.wokb, WOKB), state.wokb);

  const poke = await ethCallResult(rpcUrl, CONTRACTS.FeeRouter, POKE_BUYBACK);
  const pokeSel = revertSelector(poke.data);

  if (expectUnset) {
    record("main token unset", sameAddr(state.mainToken, ZERO), state.mainToken);
    record("main token unlocked", state.mainTokenLocked === false, String(state.mainTokenLocked));
    record(
      "pokeBuyback blocked until lock",
      !poke.ok && pokeSel === MAIN_TOKEN_NOT_LOCKED,
      poke.ok ? "pokeBuyback succeeded while unlocked" : `revert ${pokeSel || poke.error?.message}`,
    );
  } else {
    const token = tokenArg;
    record("FeeRouter.mainToken", sameAddr(state.mainToken, token), `${state.mainToken} (expected ${token})`);
    record("FeeRouter.mainTokenLocked", state.mainTokenLocked === true, String(state.mainTokenLocked));
    const meta = await readTokenMeta(rpcUrl, token);
    record("token is a V1.6 launch", meta.isLaunch === true, String(meta.isLaunch));
    record("token quote is WOKB", sameAddr(meta.quote, WOKB), meta.quote);
    record(
      "buyback reserve readable",
      typeof state.pendingBuybackOKB === "bigint",
      `pendingBuybackOKB=${state.pendingBuybackOKB} wei`,
    );
    record(
      "pokeBuyback no longer MainTokenNotLocked",
      buybackPathReady(poke, MAIN_TOKEN_NOT_LOCKED),
      poke.ok
        ? "dry-run succeeded"
        : isContractRevert(poke)
          ? `dry-run reverted ${pokeSel} (later guards such as cooldown or TWAP are allowed)`
          : `buyback call failed without a contract revert: ${poke.error?.message || pokeSel || "no revert data"}`,
    );
  }

  if (siteUrl) {
    const docs = await fetchText(new URL("/docs", siteUrl).href);
    record("site /docs HTTP", docs.status === 200, `${docs.status} ${docs.url}`);
    const snapRes = await fetchText(new URL("/api/snapshot?chain=mainnet", siteUrl).href);
    let snap = null;
    try {
      snap = JSON.parse(snapRes.text);
    } catch {
      snap = null;
    }
    record("site snapshot HTTP", snapRes.status === 200 && Boolean(snap), `${snapRes.status}`);

    if (expectUnset) {
      const unsetCopy = /isn't one yet|not out yet|no official token|There isn't one yet/i.test(docs.text);
      record("site /docs still unset", unsetCopy, unsetCopy ? "docs still say there is no official token" : "docs HTML no longer shows the unset copy");
      if (snap?.feeRouter) {
        record(
          "site snapshot main token unset",
          !snap.feeRouter.mainToken || sameAddr(snap.feeRouter.mainToken, ZERO),
          String(snap.feeRouter.mainToken),
        );
      }
    } else {
      record("site /docs shows token", siteShowsToken(docs.text, tokenArg), tokenArg);
      if (snap?.feeRouter) {
        record("site snapshot mainToken", sameAddr(snap.feeRouter.mainToken, tokenArg), String(snap.feeRouter.mainToken));
        record("site snapshot locked", snap.feeRouter.mainTokenLocked === true, String(snap.feeRouter.mainTokenLocked));
      } else {
        record("site snapshot feeRouter", false, "missing feeRouter in /api/snapshot");
      }
      const burn = await fetchText(new URL("/?tab=burn", siteUrl).href);
      record("site burn tab HTTP", burn.status === 200, String(burn.status));
      const burnShows = siteShowsToken(burn.text, tokenArg) || siteShowsToken(docs.text, tokenArg);
      record("site shows official token", burnShows, burnShows ? tokenArg : "address not found in /docs or /?tab=burn HTML");
    }
  }
} catch (e) {
  record("rpc", false, e.message || String(e));
}

finish();
