# scripts

Repository maintenance and verification scripts. All of them run on Node 20+ with no extra dependencies unless noted.

| Script | Purpose |
| --- | --- |
| `check-manifests.mjs` | Checks deployment manifest, SDK, and web address/quote parity (run in CI). |
| `token-creation-code.mjs` | Checks or regenerates the LaunchpadToken creation bytecode used for custom token addresses (checked in CI). |
| `export-abis.mjs` | Exports compiled contract ABIs. |
| `check-rpc-health.mjs` | Checks X Layer RPC endpoint health. |
| `verify-live-mainnet.mjs` | Read-only on-chain checks of the X Layer Mainnet (196) deployment. |
| `verify-production.mjs` | End-to-end verification of the live website and its APIs after a deployment. |
| `launch-monitor.mjs` | Read-only launch-day checks of the site, APIs, RPCs, V1.6 FeeRouter, and keeper wallet. |

## verify-production.mjs

Validates a deployed OKPad site (default `https://okpad.family`) end to end. It only reads: every request is a GET, or a POST that the server is expected to reject. It never sends a transaction.

```bash
# Full v1.4 verification of live production (default mode)
node scripts/verify-production.mjs --url https://okpad.family

# Baseline verification of the current live v1.3.0 release:
# checks that only exist in v1.4 are reported as PENDING instead of FAIL when absent
node scripts/verify-production.mjs --mode baseline

# Let the script pick the mode by detecting v1.4 on the target
node scripts/verify-production.mjs --mode auto

# Also render every page in headless Chromium at 1280x800 (desktop) and 390x844 (mobile)
node scripts/verify-production.mjs --playwright

# Machine-readable output
node scripts/verify-production.mjs --json
```

### Options

| Option | Meaning |
| --- | --- |
| `--url <url>` | Target site. Defaults to `https://okpad.family`. |
| `--mode v14` | Default. Every check, including v1.4 features, is required. |
| `--mode baseline` | Checks for the live v1.3.0 release are required. v1.4-only features (`/referrals`, `volume24hUsd`, market API, comments API, OG image) show as `PENDING` when they are missing, and are fully checked if they are already live. |
| `--mode auto` | Uses `v14` when `/referrals` or the market API answers HTTP 200, otherwise `baseline`. |
| `--v14` | Also requires `/referrals` while in baseline mode. |
| `--playwright` | Adds browser checks: HTTP 200, 0 console errors, 0 status dots, 0 `animate-pulse`/`animate-ping`, and no horizontal overflow, on desktop and mobile. Needs the optional `playwright` package and Chromium (`npm i -D playwright && npx playwright install chromium`). Run it against the deployed domain: on `localhost`/`127.0.0.1` the wallet login provider refuses to load inside its frame, which logs console errors that do not happen on `okpad.family`. |
| `--json` | Prints the results as JSON. |

### What is checked

- **Routes:** HTTP 200 and HTML for `/`, `/docs`, `/leaderboard`, `/profile`, `/token/0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F`, plus `/referrals` in v1.4 mode, with `--v14`, or when detected.
- **Snapshot API** (`/api/snapshot?chain=mainnet`): valid `tokens` array; 29 quote pairs (`quotes.length === 29` when the snapshot exposes `quotes`, otherwise the factory's `allowedQuoteCount()` read through the site's read-only `/api/rpc` proxy, cross-checked with the homepage "Quote Pairs" figure); `priceUsd`, `marketCapUsd`, and `quoteUsd` are positive plain decimals; no scientific notation in price fields; `volume24hUsd` present and valid on every token.
- **Market API** (`/api/token/<address>/market?chain=mainnet&timeframe=1h`): HTTP 200 JSON with `ohlcv`, `trades`, `holders`, and `top10Pct`; candles, trades, and holders non-empty and well formed; `top10Pct` between 0 and 100.
- **Security:** `/api/rpc` rejects an `eth_getLogs` span over 100 blocks (HTTP 400) and a body over 100 KB (HTTP 413); `POST /api/comments` with a forged signature is rejected (HTTP 400 or 401); `/api/og/token/<address>` returns HTTP 200 `image/png` with a valid PNG signature.
- **UI hygiene:** the rendered HTML of every checked page has no `●`, no `animate-pulse`, no `animate-ping`, and no scientific notation in visible text.

Transient network errors and HTTP 502/503/504 responses are retried twice before a check fails.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Every required check passed (`PENDING` items do not fail a baseline run). |
| 1 | At least one required check failed. |
| 2 | Bad command-line arguments. |

## launch-monitor.mjs

Read-only checks for launch day. No key and no paid service.

```bash
node scripts/launch-monitor.mjs
node scripts/launch-monitor.mjs --json
```

It checks that `https://okpad.family` loads, that `/api/snapshot`, `/api/site-status`, `/api/metrics`, and `/api/search` return sane JSON, that both public X Layer RPCs answer on chain 196, that the V1.6 FeeRouter responds, and that the keeper wallet has sent a transaction in the last 12 hours and holds at least the 0.0005 OKB gas reserve. A high keeper balance never fails. The scheduled workflow `.github/workflows/launch-monitor.yml` runs the same checks every 10 minutes and keeps a single GitHub issue labeled `monitor`.

Exit 0 when every check passed, 1 when any check failed, 2 on bad arguments.
