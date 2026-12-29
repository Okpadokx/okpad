# Changelog

All notable changes to OKPad are documented in this file.

## Unreleased

### Added
- **Protocol & Contract Map and Security Verification Report:** Upgraded `README.md` with a Mermaid architecture diagram, clickable contract map, all 6 Sourcify exact-match verification links, and reproducible verification commands; added `docs/SECURITY_AUDIT_REPORT.md` with live `forge test --fuzz-runs 2000`, `forge coverage --ir-minimum --report summary`, `forge build --sizes`, and static-analysis results.
- **Verifiable CI proofs (PR #52):** The `Security` workflow publishes Foundry, Slither, and live Mainnet `196` verification results to job summaries and downloadable artifacts.
- **Interactive TradingView chart (PR #53):** Token pages gained a TradingView chart with `1m` / `5m` timeframes and a phone-only trade bar.
- **Referrals (PR #56):** Users can enter the code of the person who invited them and customize their own referral code.
- **GitHub issue forms:** Added structured bug report and feature request forms and an issue template chooser that links security reports to `SECURITY.md`.

### Changed
- **Web terminal UI polish (PR #16):** Refined the `okpad.family` terminal interface, fixed launch market-cap presets, mobile Trade tab overlap, and liquidity labels.
- **Web visual redesign and Holder Dividends UI:** Rebuilt `okpad.family` with live USD price/market-cap formatting (subscript-zero notation), a binary "Send 100% of Creator Fees to Token Holders" toggle on Launch, and a Holder Dividends staking/claim panel wired to live Mainnet `196` `HolderDividendFactory`.
- **Terminal visual upgrade (PR #54):** Layered carbon surfaces, gradient-ring token avatars, and color-coded price-change pills.
- **Homepage header and Launch tab (PR #50):** Cleaned up the homepage header, refreshed the OpenGraph card, and sharpened the Launch tab.
- **Community health files:** Expanded `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and the pull request template.

### Fixed
- **Buy buttons (PR #55):** Launchpad and token Buy buttons now open wallet connect when disconnected, switch to X Layer Mainnet `196` when needed, send standard buys as a single native OKB transaction, refresh the quote on click, and show inline status, errors, and an explorer link.

---

## v1.4.0 — 2026-12-28

**Live Market Feeds, Security Hardening, Terminal UX & Full Test Suite** (Release PR #36)

### Added
- **Live market data:** 24h USD volume and 24h % price change on market feeds and token pages, OHLCV candles and a merged trade feed from `/api/token/<address>/market`, Top Holders built from chunked ERC-20 `Transfer` logs, an interactive token chart with Candlestick and Line views, and Trending and Top Volume feed filters.
- **Terminal UX:** `/` keyboard shortcut for token search, single-row feed filters, one-click contract address copy with confirmation toasts, and a sticky trade bar on token pages at 390px mobile widths.
- **Wallet-signed token comments** with server-side signature verification, a client-side CREATE2 vanity salt miner, and dynamic OpenGraph share cards for token pages.
- **Source-only, not deployed:** `ReferralVault.sol` on-chain referral fee sharing with the `/referrals` UI, and the OKPad V2 immutable anti-sniper opening fee decay hook.
- **Developer tooling:** `@okpad/cli` developer CLI backed by `@okpad/sdk`, a TypeScript X Layer event indexer, an OpenAPI 3.1 spec for the web API (`docs/openapi.yaml`), 3 runnable `@okpad/sdk` examples, a Uniswap TokenList of the 32 verified X Layer quote assets, architecture spec, threat model, and deployment runbook, a read-only `contracts/script/VerifyMainnet196.s.sol` verifier (41/41 live checks passed on Mainnet `196`), a Foundry gas benchmark suite (`docs/GAS_BENCHMARKS.md`), and `scripts/verify-production.mjs` for okpad.family.

### Security
- `/api/rpc`: DoS guard with a 100-block `eth_getLogs` range limit, an LRU cache, and rate limiting.
- `/api/comments`: atomic nonce consumption (replay protection) and rate-limit enforcement.
- Four OKPad V2 hook security fixes.

### Tests
- Foundry: 173/173 passed across 20 suites (`forge test --no-match-path "*Fork*"`), including 30 adversarial edge-case tests and 6 stateful invariant suites; `src/` line coverage 88.00%.
- SDK / CLI / MCP / indexer: 187 passed (SDK 76, CLI 46 with 1 optional live test skipped, MCP 30, indexer 35), 0 failed.

### Deployment status
- V1 contracts on X Layer Mainnet `196` are untouched by this release. V2 and `ReferralVault` remain undeployed.

---

## v1.3.0 — 2026-12-28

**Security Hardening, V2 SDK & MCP Tools** (PRs #11, #12, #13)

### Security
- Published internal security review in `docs/SECURITY_REVIEW.md` and fixed three findings in undeployed `contracts/src/v2/OKPadV2Hook.sol`:
  - **V2-01 (High):** `_resolveTrader` now relies strictly on `PoolManager`-authenticated `sender`, blocking `hookData` spoofing of snipe-exempt wallets or victim throttle griefing.
  - **V2-02 (Medium):** `depositAndAccrueFee` uses balance-delta accounting (`balanceAfter - balanceBefore`) to prevent fee-on-transfer / deflationary token insolvency.
  - **V2-03 (Medium):** `claimCreatorFees` allows permissionless settlement to the immutable `HolderDividendPool` when holder dividends are enabled.
- Added 18 adversarial unit and fuzz tests in `contracts/test/OKPadSecurityEdgeCases.t.sol`.

### Added
- `sdk/src/v2.ts`: OKPad V2 Uniswap V4 bindings, anti-snipe fee math, launch-config validation, and calldata builders (42 passing SDK tests).
- Two new `@okpad/mcp` V2 tools (`okpad_v2_calculate_antisnipe_fee`, `okpad_v2_validate_launch_config`), bringing the MCP server to 9 tools (11 passing MCP tests).

---

## v1.2.0 — 2026-12-28

**Uniswap V4 Hooks, Agent MCP & Partner SDK** (PRs #6, #7, #8)

### Added
- **OKPad V2 Uniswap V4 Hooks (source-only, undeployed):** Added `contracts/src/v2/OKPadV2Hook.sol` and `contracts/src/v2/OKPadV2Factory.sol` targeting X Layer Mainnet `196` `PoolManager` (`0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32`) with linear anti-snipe fee decay (`Off` / `3s` / `20s` / `60s`), up to 32 snipe-exempt wallets, `antiMev` / `autoBurn` / `deepenLp` modules, split buy/sell tax (`<= 500` bps each), permanent LP lock, and a live V4 fork test.
- **Agent MCP Server (`@okpad/mcp`):** JSON-RPC 2.0 stdio server with 7 initial tools for live Mainnet `196` reads and unsigned launch / dividend transaction building.
- **Partner SDK (`sdk/src/partner.ts`):** `createPartnerLauncher` and `buildPartnerLaunchPlan` for third-party launchpad integrations.

---

## v1.1.0 — 2026-12-28

**Holder Dividends Mainnet Deployment & Foundry Submodules** (PRs #1, #2, #3, #4, #5)

### Added
- **Holder Dividends live on X Layer Mainnet `196`:** Deployed `HolderDividendFactory` (`0x0E5A639F612164c4fA7F4a90400f5Ea50E86a675`, block `79687464`) and `HolderDividendPool` implementation (`0xc8d6936f4779cb422c3AD3Bf2a00bD6A1F75E4dC`), wired to live `FeeRouter` and `DirectLaunchFactory`, enabling binary 100%-to-holders creator fee routing.
- Added `@okpad/sdk` dividends module and `docs/HOLDER_DIVIDENDS.md`.

### Changed
- Converted `contracts/lib/forge-std` (v1.18.0) and `contracts/lib/openzeppelin-contracts` (5.7.0) to pinned git submodules and updated CI to check out submodules recursively.
- Aligned CI job names with `main` branch protection required checks.

---

## v1.0.0 — 2026-12-28

**X Layer Mainnet (`196`) Launch**

### Added
- Deployed core V1 contracts to X Layer Mainnet `196`: `DirectLaunchFactory` (`0x404d34F44eE7774d87b2de1F67553b3B94b756bc`), `FeeRouter` (`0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A`), `LpLocker` (`0xF843eB7764B600ed269A7268eAAf5148449ABa79`), and `TaxRouter` (`0x9916b85f6fcf412290fBc3Fd3262d510727da922`).
- Enabled **32 verified X Layer quote pairs** on `DirectLaunchFactory` (`OKB`, `USDC`, `USDG`, `USDT0`, `xBTC`, `xETH`, `xSOL`, and wrapped equities).
- Verified 6 live Mainnet launches (`OKTEST`, `OKTEST2`, `OKTAX1`, `OKTAX2`, `OKRECIP`, `OKTAX3`) end-to-end across presets, tax tiers, custom recipients, swaps, LP fee collection, and exact `70/10/20` splits.
- Shipped Next.js 15 web app at [okpad.family](https://okpad.family) with Multicall3 reads, RPC failover, and Privy wallet auth.
- Shipped `@okpad/sdk`, X Layer event `indexer/` artifacts, exported `abis/`, manifest parity scripts, 4-job GitHub Actions CI, and core protocol documentation.
