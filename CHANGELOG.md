# Changelog

All notable changes to OKPad are documented in this file.

## [1.9.0] - Unreleased

### OKPad V1.6 on X Layer Mainnet 196
- **New launches use V1.6** (blocks `79,879,987`–`79,880,122`, built from `e6c1fcc`). Addresses and the list of contract changes are in [Contracts](./docs/contracts.md).
- **V1.5 tokens keep working.** They stay on the V1.5 contracts, kept as `previousV1_5` in the manifest, and still list, trade, earn and pay dividends. The keeper serves both versions.
- Manifest, web, SDK, CLI, MCP, indexer, keeper and docs moved to V1.6, with the LaunchpadToken bytecode of the deployed `LaunchpadTokenDeployer` for custom token addresses.
- V1.6 live test tokens (V16USD, V16DIV, V16TAX) added to `HIDDEN_EXPLORE_TOKENS`.
- Top Traders leaves out the contracts of both versions, and Analytics says that it counts the current contracts only.

### Burn Map
- **The Burn Map is live** at `/map`: 100 tiles that coins take by burning their own supply, with war chests at `/map/chests` that follow orders signed with ML-DSA-65. Addresses are in [Contracts](docs/contracts.md#burn-map), rules and limits in [Burn Map](docs/burn-map.md).

### Buy Back and Burn for Every Coin
- **`CoinBurner` and `CoinBurnerFactory`** (not deployed yet): a creator can name a coin's own burner as fee recipient at launch. The creator fees then buy that coin and burn it. No owner, no withdrawal, and no change to the live contracts. Rules and limits are in [Buy Back and Burn](docs/coin-burner.md).

### Web, Tools & Docs
- **Production gate:** pull requests to `main` typecheck the web app in CI. **Independent review** runs the verification checks and posts one evidence review as the Actions bot. Contract deploys stay manual.
- **Launch asks for a wallet first:** with no wallet connected, the launch page asks to connect one before the form, instead of letting the form be filled and failing at the end.
- **Launch image upload:** with `TOKEN_IMAGE_UPLOAD` on, the launch form takes a PNG, JPG, WebP or GIF file instead of a pasted image link. The file is stored in a public Blob store under `token-images/` and the https URL is written to token metadata. Launching with no image still works. Animated GIFs count each frame once against the 40 megapixel cap.
- **Wallet login after connect:** the sign-in chooser opens first. After a wallet is picked, the site connects it and switches it to X Layer 196 before Privy asks for the sign-in signature. A wallet that never answers times out with a message, and that request is not sent again while the first one is still open. Email, passkey and X stay available. The page policy also allows Privy's sign-in worker and frames.
- **MetaMask without X Layer:** connecting asks the wallet to add X Layer 196 (`https://rpc.xlayer.tech`, OKB, `https://www.oklink.com/xlayer`) and switch to it. A wallet that stays on another network shows a Switch to X Layer button.
- **Phone launch Continue:** on a 390×844 screen, Continue on `/?tab=launch` stays fully above the bottom tab bar without scrolling.
- **OK address ending:** when `NEXT_PUBLIC_OK_ADDRESS=on`, the launch review step fills the existing launch salt so the new token address ends in `0C0C`. A user-picked custom salt still wins, and the review step says when that address will not end in `0C0C`. The site re-checks `predictToken` before sending, re-mines if the creator nonce moved, and falls back to a normal salt if mining fails. Token pages treat a `0C0C` ending as a sign, not proof.
- **Owner address:** docs, manifests, moderation and the keeper now name `0x448311052223c8B090e9f5d0D5E33881f3AE97af` as the owner of the live contracts. The deployer address is unchanged.
- **Public read limits:** `/api/snapshot`, `/api/metrics`, `/api/sparklines`, token pages and market reads now refuse a visitor who asks too often, so one client cannot keep rebuilding those answers from X Layer.
- **Fake OKPad coins on fallback reads:** when the home page has to read X Layer itself, impersonation tokens stay out of the list, and the first selected trade is a public token.
- **Claim section:** the Earn section is now called Claim. `/claim` is the page, and `/earn` redirects there.
- **Treasury fee row:** the 10% row is labeled OKPad treasury. Its received total is the pool-fee share plus launch fees, with those two parts shown under the total.
- **Docs tax range:** the site docs now say a creator can add a tax of 0% to 5%, matching the launch form and the factory cap.
- **Faster keeper payouts (after launch):** native holder payouts skip amounts below the gas cost of paying them, empty rounds send nothing, a high keeper balance only warns, and a prepared transaction is saved before broadcast so a retry cannot pay twice. A later run rebroadcasts that same signed transaction, clears a hash that was never broadcast, or follows a replacement instead of waiting on the old hash. A failed nonce read sends nothing. The scheduled state check keeps the saved hash. The native payout floor covers the 100,000 gas a holder payment can use. The always-on default tick is 5 minutes. The GitHub schedule stays every 15 minutes until the owner changes it.



- **Low prices on 6, 8 and 9 decimal pairs:** a stored token price now keeps fractional quote units, so a USDC pair priced below one raw unit is no longer shown as having no price. Market caps stay in raw quote units, and snapshots saved before this change keep their old units.
- **Analytics across contract versions:** volume, fees, launches and buybacks are counted over every OKPad contract set, each once, and stay counted after the site moves to newer contracts. When one set can't be read, `/analytics`, the leaderboard and the home page say so. The published history file keeps one history per contract set.
- **Launch guards:** keeper gas is counted once, a failed keeper simulation cannot send, quote decimals of zero stay zero, and a missing wallet chain is not treated as X Layer.
- **Launch social links:** X, Telegram and website stay optional. Handles and t.me links are stored as https links, javascript URLs are rejected, and each link is capped at 200 characters. The review step, preview and token page show them.
- **Search over every token:** with more than 500 tokens, search on the home page and the Trade tab now also asks the server, so older tokens are found. It says when it is searching, when it failed and when there are more matches than it shows. The trade form stays on the chosen token when the list leaves it out.


## [1.8.0] - 2026-12-29

### OKPad V1.5 on X Layer Mainnet 196
- **Cancun launch fix:** contracts compiled for `cancun` so non-OKB quoted launches work on X Layer 196; CI opcode guard added.
- **LaunchpadTokenDeployer:** dedicated CREATE2 deployer for `LaunchpadToken`; `LaunchpadToken` transfer hook notifies dividend pools.
- **Automatic holder dividends:** no staking; on-chain time-weighted rounds (minimum 300 seconds), full-exit forfeiture, permissionless keeper payouts, `claim()` fallback, 90-day expiry for undeliverable payouts.
- **Permissionless treasury sweep** and **automatic TWAP-guarded buyback & burn** to `0x…dEaD` after the main token is locked.
- **Deployment:** blocks `79,809,137`–`79,809,277`; all 7 contracts are Sourcify `exact_match` (the `HolderDividendPool` implementation matches on runtime bytecode); live E2E 126/126 checks passed, including a USDC-quoted launch, an automatic-dividend launch, and a taxed OKB launch.

### Web, Tools & Docs
- Manifest, ABIs, web, SDK, CLI, MCP, indexer, and keeper wired to V1.5; V1.4 kept as `previousV1_4`.
- Keeper (`keeper/`), `dividend-keeper` and `metrics-snapshot` workflows, `/analytics` page and `/api/metrics`.
- V1.5 live E2E verification tokens (V15USD, V15DIV, V15TAX) added to `HIDDEN_EXPLORE_TOKENS`.
- Live automatic buyback verification on a separate test deployment of the same V1.5 bytecode: 24/24 checks passed, including a keeper `pokeBuyback` that burned the bought tokens to `0x…dEaD`.
- Launch and action errors show inline next to the button, with invalid launch fields marked in red and a short instruction.

## [1.7.0] - 2026-12-29

### Security & Contracts (OKPad V1.4 on X Layer Mainnet 196)
- **Strict TWAP floor across all fee swap paths (`LpLocker` V1.4):** Enforced `max(minQuoteOut, twapMin)` on both `_collectFees` and `swapPendingTokenFees` whenever the adaptive `[60s, 300s]` TWAP window is available, and restricted the no-TWAP-floor path strictly to `owner()`. Closes the creator dump-and-buyback bypass on token-side LP fees while keeping TWAP-protected chunked recovery working. Zero ABI changes.
- **Executor-only buybacks with explicit validated V3 routes (`FeeRouter`):** Restricted `executeBuybackAndBurn(amountIn, minTokensOut)` and `executeBuybackAndBurnQuote(quote, amountIn, path, minWokbOut, minTokensOut)` to an owner-set `buybackExecutor`. Removed automatic pool discovery and enforced canonical 1–3 hop V3 path validation with nonzero minimums on both legs.
- **Per-creator CREATE2 nonce & atomic dividend attachment (`DirectLaunchFactory`):** Replaced global `launchNonce` with per-creator `creatorNonce[creator]` and added one-shot `setDividendFactory` with atomic `HolderDividendPool` deployment/attachment when `feeRecipient == dividendFactory`.
- **Safe TWAP fee collection & NFT guard (`LpLocker`):** Bumped pool observation cardinality to 32, added adaptive `[60s, 300s]` TWAP window via `slot0()` + `observations()`, removed the zero-minimum swap fallback, added authorized chunked `swapPendingTokenFees(token, amountIn, minQuoteOut)`, and hardened `onERC721Received` to reject arbitrary NFTs.
- **Mainnet deployment & verification:** Deployed all 6 V1.4 contracts on X Layer Mainnet 196 (blocks `79,791,453`–`79,791,529`) with 6/6 Sourcify `exact_match`; verified via live E2E (`V14STD`, LP `#99915`, 70/10/20 routing) and full Foundry regression suite (237 non-fork tests across 28 suites + live fork checks).

### Web, SDK, CLI, MCP, Indexer & Reproducible Security Evidence
- Wired `deployments/xlayer-196.json` (preserving V1.3 as `previousV1_3` and V1.2 as `previousV1_2`), `abis/`, `web/`, `sdk/`, `cli/`, `mcp/`, and `indexer/` to V1.4 contracts, atomic dividend launches, `creatorNonce`, and V1.4 parked-fee rules.
- Hardened the web app from the internal app review: gated buyback UI to `buybackExecutor` with a QuoterV2 slippage floor, added human-readable decoders for all V1.3/V1.4 custom errors, and added IP rate limiting prior to signature verification on `POST /api/comments`.
- Added reproducible internal verification evidence (`make security-evidence`, `scripts/security-evidence.mjs`), published `docs/RISK_TO_TEST_MAP.md`, `docs/V1_4_MAINNET_VERIFICATION.md`, and `docs/INTERNAL_REVIEW_HISTORY.md`.

## [1.6.1] - 2026-12-29

### Changed
- **Documentation aligned with live V1.2:** `SECURITY.md`, `ARCHITECTURE.md`, and the `docs/` reports now describe the live X Layer Mainnet `196` system as V1.2 with the V1.2 addresses from [`deployments/xlayer-196.json`](./deployments/xlayer-196.json). The `SECURITY.md` supported-versions row reads "Latest tagged release and `main`". The V1.2 `V12TEST` and `V12DIV` pool addresses in [`docs/ECOSYSTEM_INTEGRATIONS.md`](./docs/integrate.md) and the V1.2 LP NFT IDs in [`docs/TESTING.md`](./docs/testing.md) match the live snapshot. The historical V1.1 verification report and upgrade notes now carry a note that V1.2 superseded them. Test baselines in the README, `SECURITY.md`, and docs match the current suites: 221 non-fork Foundry tests across 25 suites, 248 including 27 live fork tests across 33 suites, and 229 JavaScript/TypeScript tests passed (1 optional live CLI test skipped).
- **Review priorities wording:** Section 10 of [`docs/AUDIT_READINESS_REPORT.md`](./docs/security/internal-reviews.md) is now "Prioritized Security Review Areas", and the matching reference in [`docs/SECURITY_AUDIT_REPORT.md`](./docs/SECURITY_AUDIT_REPORT.md) uses the same neutral wording.
- **README tagline:** The README tagline is now "Token launchpad on X Layer Mainnet (Chain ID 196)."
- **Docs page:** Removed the two V1.2 reference-token tiles (token and pool) from the `/docs` contract addresses list, and removed the outdated Foundry test count from the CI workflow link label.

### Fixed
- **Leading-dot and trailing-dot quote amounts:** `parseQuoteUnits()` in [`web/lib/format.ts`](./web/lib/format.ts) now accepts amounts such as `.5` and `5.`, with regression tests in `web/lib/__tests__/format.test.ts`. A bare `.` is still rejected.

- **Exact BigInt quote-amount parsing on token launch:** Replaced floating-point `Number(...) * 10**decimals` math in `web/components/LaunchApp.tsx` with exact `parseQuoteUnits()` in `web/lib/format.ts`, preventing precision loss on 18-decimal non-OKB quotes and `BigInt(NaN)` crashes on malformed input (with regression tests in `web/lib/__tests__/format.test.ts`).
- **USDT-safe ERC-20 approval handling:** Updated `web/lib/trade.ts` and `web/components/LaunchApp.tsx` to check existing allowance before prompting and reset non-zero insufficient allowances to `0` before approving the new amount.
- **RPC proxy cache & rate-limit hardening:** Prevented `/api/rpc` from caching JSON-RPC error payloads (`isCacheableRpcResponse`), enforced 32-byte hex `blockHash` validation in `eth_getLogs`, and preferred Vercel/trusted proxy headers (`x-vercel-forwarded-for`, `x-real-ip`) over spoofable `x-forwarded-for` in `extractClientIp`.
- **Referral code API protection:** Added per-IP rate limiting (30 writes/min) and single-use signature replay protection to `POST /api/referrals/codes`.
- **Vanity miner sanitization parity & V1.2 docs/E2E cleanup:** Matched `VanitySaltMiner.tsx` name/symbol sanitization to `LaunchApp.tsx`, updated V1.2 reference token labels in `web/app/docs/page.tsx` (`OKTEST` → `V12TEST`), updated E2E tagline assertions in `web/scripts/e2e-ui.mjs` and `web/scripts/e2e-fork.mjs`, and added `HolderDividendFactory` to `indexer/config.yaml`.

### Security & CI
- **Manifest parity enforcement:** Extended `scripts/check-manifests.mjs` to verify `HolderDividendFactory`, `HolderDividendPool`, `deployBlock` (`79743789`), and `indexer/` config/handler parity on every PR.
- **CI hardening:** Added `npm run typecheck` for `@okpad/mcp`, switched web unit test execution in CI to glob auto-discovery (`test/*.test.mjs lib/__tests__/*.test.ts`), and expanded `security.yml` static secret scanning to cover all app and tooling workspaces.

## [1.6.0] - 2026-12-29

### Added
- **OKPad V1.2 Mainnet `196` Deployment (blocks `79,743,789`–`79,744,089`):** Deployed fresh core contracts incorporating the PR #77 hardening fixes (`LaunchMath` Q128 overflow fix for `xBTC` in both token orderings, `increaseObservationCardinalityNext(16)` on every launched pool, `_everListedQuote` deduplication, `FeeRouter.setAndLockMainToken` WOKB guard, and `LpLocker` token-fee accounting fix):
  - `DirectLaunchFactory`: `0x9f86EE6bFb1A2b2f987e50b1278beD04ABc6571B`
  - `FeeRouter`: `0x14489bc7eD406bb64C21632Fb2A8B0c29C581eF1`
  - `LpLocker`: `0x2b04be3aD0A6Fef5fEa96F23490d693c3D68529c`
  - `TaxRouter`: `0x67F693f774667ee555c088ED2aa28C46Cb969bA5`
  - `HolderDividendFactory`: `0x4631D63bd7eF9bfcc6d51d03807f5cC173C53b74`
  - `HolderDividendPool` (impl): `0xD1Cdd33d78a774E97CdcE0a223D343001DD3E558`
- **Automated Source-Parity Verification:** Extended `scripts/verify-live-mainnet.mjs` (run in CI) to verify Sourcify v2 `exact_match` and byte-for-byte source parity against `contracts/src/` for all 6 deployed contracts.
- **V1.2 Verification & Fork Suite:** Added [`docs/V1_2_MAINNET_VERIFICATION.md`](./docs/archive/v1-2-mainnet-verification.md) (21/21 live E2E txs for `V12TEST` and `V12DIV`) and [`contracts/test/V1_2LiveForkVerification.t.sol`](./contracts/test/V1_2LiveForkVerification.t.sol) proving `xBTC` launches in both token orderings and 8 adversarial / PR #77 guards on a live Mainnet `196` fork.

### Changed
- **Repository & Web Manifests:** Updated `deployments/xlayer-196.json` (preserving V1.1 under `previousV1_1`), `deployments/xlayer-196-quotes.json`, `web/`, `sdk/`, `cli/`, `mcp/`, `indexer/`, scripts, and docs to V1.2.
- **Explore Feed Visibility:** Added `V12TEST` and `V12DIV` to `HIDDEN_EXPLORE_TOKENS` in `web/lib/config.ts` so the default public feeds stay clean while keeping direct `/token/<address>` proof pages live.
- **UI & Share Cards:** Removed the obsolete V1.1 `xBTC` salt workaround in `LaunchApp.tsx` and simplified public UI, metadata, and token share-card copy.

## [1.5.3] - 2026-12-28

### Changed
- **Remaining test-token traces removed from the website:** The two internal pre-launch verification tokens, `V11TEST` (`0x744fa9A12B62393Af0557af5CC71821B78Cd066a`) and `V11DIV` (`0x10393dE19F9964a47C320EC6A208574e43611603`), and stats derived from them are now also removed from the rest of the public site:
  - The Explore footer no longer shows the `OKB Fees` segment, which counted `0.000286 OKB` of fees from the verification tokens. It now shows the token count and 24h volume only.
  - The Trade tab token picker, its default selection, and its recent trades list only publicly listed tokens. With none launched, Trade shows a clean "No token selected" state.
  - The Burn tab "Pending buyback" shows `0 OKB` while no public token exists, instead of the `0.000057 OKB` buyback share from the verification tokens.
  - The Earn tab "Your fee-earning tokens" list and count omit the verification tokens. Claim and collect actions are unchanged.
  - Leaderboard Top Creators excludes creator fees from the verification tokens.
  - The empty Explore trade tape message now reads "No trades yet. New buys and sells will show up here."
- Both tokens stay live on X Layer Mainnet `196` and on GitHub, and their direct `/token/<address>` pages, Profile claim flows, `/api/snapshot`, and market APIs are unchanged. See [Explore Feed Visibility](./docs/archive/v1-1-mainnet-verification.md#explore-feed-visibility).
- **Tests:** Added unit tests for `visibleExploreTape`, `defaultPublicTradeToken`, and `publicPendingBuybackOkb`. Web unit tests: **33 passed**. JavaScript/TypeScript total: **224 passed, 1 optional live test skipped, 0 failed**.

---

## [1.5.2] - 2026-12-28

### Changed
- **Clean Explore and Leaderboard feeds:** The two internal pre-launch E2E verification tokens, `V11TEST` (`0x744fa9A12B62393Af0557af5CC71821B78Cd066a`) and `V11DIV` (`0x10393dE19F9964a47C320EC6A208574e43611603`), are now filtered out of the default Explore feed, its live trade tape and token count, the Leaderboard (Top Markets, Top Creators, and Top Traders), and the jump-search token list, so the public launchpad shows no test entries. They are listed in `HIDDEN_EXPLORE_TOKENS` in [`web/lib/config.ts`](./web/lib/config.ts). Both tokens remain live on X Layer Mainnet `196` and fully accessible through their direct `/token/<address>` pages, and `/api/snapshot` and `/api/token/<address>/market` still return them unchanged. The empty Explore state now reads "No tokens launched yet" with a Launch Token button. See [Explore Feed Visibility](./docs/archive/v1-1-mainnet-verification.md#explore-feed-visibility).

---

## [1.5.1] - 2026-12-28

**Quote registry alignment, verification scripts, and share preview refresh**

### Fixed
- **Token list:** Removed the three excluded thin xStock quotes (`wCOINx`, `wAMZNx`, `wHOODx`) from [`tokenlists/xlayer-196.tokenlist.json`](./tokenlists/xlayer-196.tokenlist.json) and updated [`tokenlists/validate.mjs`](./tokenlists/validate.mjs) to expect the 29 live V1.1 quote assets.
- **Quote registry:** Set `allowedQuoteCount` in [`deployments/xlayer-196-quotes.json`](./deployments/xlayer-196-quotes.json) to `29`, matching the 29 entries in the file and on-chain `allowedQuoteCount()`.
- **Production verification:** [`scripts/verify-production.mjs`](./scripts/verify-production.mjs) now expects 29 quote pairs, requires at least 2 live tokens, and checks the market API with the live V1.1 token `0x744fa9A12B62393Af0557af5CC71821B78Cd066a`.
- **`llms.txt`:** [`web/public/llms.txt`](./web/public/llms.txt) now lists 29 verified X Layer quote assets.

### Changed
- **Share previews:** The homepage `og:image` and `twitter:image` (and the other page layouts that reuse `/og.jpg`) now point to `/og.jpg?v=151`, so social platforms fetch a fresh copy of the OKPad share card.
- **Site metadata and Launch form:** Removed fee-split figures from the default site description and the creator fee recipient helper text. Fee details remain in the documentation.
- **Documentation (PRs #80, #81):** Dependabot updates target `develop`, and the README, changelog, governance runbook, and SDK, CLI, MCP, and indexer docs match the live V1.1 deployment.

---

## [1.5.0] - 2026-12-28

**OKPad V1.1 on X Layer Mainnet, Security Hardening & Unified Branding** (Release PR [#79](https://github.com/Okpadokx/okpad/pull/79))

### Deployment
- **V1.1 on X Layer Mainnet `196` (PR #68):** Deployed six core contracts, including `DirectLaunchFactory` (`0x6312F9f362d13fc18b1CD38ADECf451175b55b74`), which was deployed at block `79733501`. All six are Sourcify exact-match verified. V1.1 supports 29 quote assets and replaces the earlier V1 deployment for new launches. See the [deployment manifest](./deployments/xlayer-196.json) and [upgrade notes](./docs/archive/v1-1-upgrade-notes.md).
- **Live end-to-end verification (PR #71):** Recorded 21 confirmed Mainnet transactions covering standard and Holder Dividends launches, swaps, locked liquidity, fee collection, and claims in [`docs/V1_1_MAINNET_VERIFICATION.md`](./docs/archive/v1-1-mainnet-verification.md).

### Security
- **V1.1 contract protections (PRs #65, #66):** Added `FeeRouter` handling for WOKB withdrawals, nonzero minimum outputs for buybacks, `LpLocker` slippage protection, and a reserved primary quote slot in `HolderDividendPool`.
- **Dependencies (PRs #74, #78):** Updated Next.js from `15.5.9` to `15.5.31`, patched other dependency advisories, and resolved the remaining `zod` advisories with a scoped override. As of December 28, 2026, `npm audit` reports **0 vulnerabilities** across all six workspaces (`web`, `sdk`, `cli`, `mcp`, `indexer`, and `examples`).
- **CI and API hardening (PRs #52, #71, #73, #74, #78):** Strengthened web API and SDK validation, set workflow permissions to read-only, published verification results from CI, and made high and critical `npm audit` advisories fail the Dependency Audit job.
- **Security documentation (PRs #69, #72, #77):** Published the [security audit report](./docs/SECURITY_AUDIT_REPORT.md), [audit readiness report](./docs/security/internal-reviews.md), and [multisig governance runbook](./docs/admin-powers.md). These describe internal verification. The Safe multisig and timelock migration is documented but has not been executed.

### Added
- **Documentation and CI proofs (PR #52):** Published a Mermaid architecture diagram, contract map, and Sourcify verification links in `README.md`. The Security workflow uploads Foundry, Slither, and live Mainnet `196` verification results.
- **Interactive TradingView chart (PR #53):** Added a chart with `1m` / `5m` timeframes and a phone-only trade bar to token pages.
- **Referrals (PR #56):** Users can enter a referrer's code and customize their own referral code.
- **Site pages and sharing (PRs #57, #59, #62):** Added a site footer, Terms and Privacy pages, a trader and developer `/docs` hub, and per-token share metadata and OpenGraph images.
- **GitHub issue forms (PR #60):** Added structured bug report and feature request forms, with security reports directed to [`SECURITY.md`](./SECURITY.md).

### Changed
- **Unified O+K brand mark (PR #76):** Applied the white open O and emerald `#00E38A` K mark to the navigation, documentation, footer, wallet connection dialog, favicons, and share cards.
- **Flat editorial `/docs` (PR #75):** Replaced boxed headers, statistic pills, numbered section labels, and nested cards with a flat layout, and fixed the sticky header and table of contents.
- **Web interface (PRs #50, #54, #58, #61, #64, #67, #70):** Decluttered Explore and Trade panels, refined the Leaderboard, Profile, Earn, Burn, and Launch views, changed starting market-cap presets to USD-only labels, and improved SEO metadata.
- **Performance (PRs #63, #64):** Parallelized RPC and market data requests and added caching.

### Fixed
- **`xBTC` salt guard (PR #76):** The SDK and web app now select a launch salt that places the predicted token below `xBTC`, which avoids the overflow in the deployed V1.1 `LaunchMath`. If a custom salt would fail, the launch stops and asks for a different one.
- **`LaunchMath` overflow (PR #77, source only):** Fixed `LaunchMath.sqrtPriceX96FromAmounts()` for all 29 quote assets in both token orders. The same change adds pool TWAP observation slots, prevents duplicate quote entries, restricts the main buyback token to WOKB-quoted tokens, and prevents double-counting fees on retries. **These contract source changes are not deployed on X Layer Mainnet**; the live V1.1 contracts are unchanged and the web app uses the `xBTC` salt guard.
- **Buy buttons (PR #55):** Buy buttons open wallet connection when disconnected, switch to X Layer Mainnet `196` when needed, and send standard buys as a single native OKB transaction.

### Tests
- Baseline on `develop` at `45cb298`: **235/235** Foundry tests passed (**212** non-fork and **23** live Mainnet fork tests), including **18,000** fuzz inputs and **65,536** calls across seven invariant suites. JavaScript/TypeScript tests: **216 passed, 1 optional live test skipped, 0 failed**. See [`docs/AUDIT_READINESS_REPORT.md`](./docs/security/internal-reviews.md).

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
