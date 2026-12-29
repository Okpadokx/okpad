# OKPad

[![CI](https://github.com/Okpadokx/okpad/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Okpadokx/okpad/actions/workflows/ci.yml)
[![Security](https://github.com/Okpadokx/okpad/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/Okpadokx/okpad/actions/workflows/security.yml)

**[Continuous Automated Security Verification — Slither Static Analysis, Foundry Fuzzing & Stateful Invariants, and Live Mainnet 196 On-Chain Verification (independently reproducible via GitHub Actions)](https://github.com/Okpadokx/okpad/actions/workflows/security.yml)** · [CI runs](https://github.com/Okpadokx/okpad/actions/workflows/ci.yml) · [Security runs](https://github.com/Okpadokx/okpad/actions/workflows/security.yml) · [Audit Readiness Report](./docs/AUDIT_READINESS_REPORT.md) · [Security & Coverage Ledger](./docs/SECURITY_AUDIT_REPORT.md)

Test, Slither, and live Mainnet 196 on-chain verification results are published in the live [GitHub Actions logs](https://github.com/Okpadokx/okpad/actions) and run artifacts, so they can be reproduced independently rather than taken from this repository's own reports.

Token launchpad on X Layer Mainnet (Chain ID 196).

**Deployment status:** OKPad **V1.5** is live on X Layer Mainnet. V1.4 is superseded; its immutable contracts remain on-chain for tokens launched on V1.4. See [`docs/V1_5_MAINNET_VERIFICATION.md`](./docs/V1_5_MAINNET_VERIFICATION.md).

**Core protocol contracts:** [`DirectLaunchFactory.sol`](./contracts/src/DirectLaunchFactory.sol) · [`LaunchpadTokenDeployer.sol`](./contracts/src/LaunchpadTokenDeployer.sol) *(V1.5)* · [`FeeRouter.sol`](./contracts/src/FeeRouter.sol) · [`LpLocker.sol`](./contracts/src/LpLocker.sol) · [`LaunchpadToken.sol`](./contracts/src/LaunchpadToken.sol) · [`HolderDividendPool.sol`](./contracts/src/HolderDividendPool.sol)

Every token launches with a fixed `1,000,000,000` supply directly into a single-sided 1% Uniswap V3 pool, permanently locks its LP NFT in `LpLocker`, and routes all trading and optional tax fees through `FeeRouter` on an exact **70% creator / 10% treasury / 20% buyback & burn** split — with a binary **Holder Dividends** option that routes 100% of the 70% creator share to token holders (on V1.5: automatic no-staking time-weighted rounds computed on-chain with wallet push payouts and a `claim()` fallback; on V1.4: staking pools).

- **Live App:** [okpad.family](https://okpad.family)
- **Current Release:** [Latest release](https://github.com/Okpadokx/okpad/releases/latest) (see [`CHANGELOG.md`](./CHANGELOG.md))
- **Network:** X Layer Mainnet (`196`) · RPC `https://rpc.xlayer.tech`
- **Explorer:** [OKX X Layer Explorer](https://www.okx.com/web3/explorer/xlayer)
- **Audit Readiness Report:** [`docs/AUDIT_READINESS_REPORT.md`](./docs/AUDIT_READINESS_REPORT.md)
- **Security & Coverage Ledger:** [`docs/SECURITY_AUDIT_REPORT.md`](./docs/SECURITY_AUDIT_REPORT.md)
- **V1.5 Mainnet Verification & QA (live on X Layer Mainnet):** [`docs/V1_5_MAINNET_VERIFICATION.md`](./docs/V1_5_MAINNET_VERIFICATION.md)
- **V1.4 Mainnet Verification & QA (historical, superseded):** [`docs/V1_4_MAINNET_VERIFICATION.md`](./docs/V1_4_MAINNET_VERIFICATION.md)
- **Internal Security Review History (V1.1 → V1.5 + App):** [`docs/INTERNAL_REVIEW_HISTORY.md`](./docs/INTERNAL_REVIEW_HISTORY.md)
- **Risk-to-Test Map (internal verification):** [`docs/RISK_TO_TEST_MAP.md`](./docs/RISK_TO_TEST_MAP.md), regenerated with `make security-evidence`

---

## Protocol Architecture

```mermaid
flowchart LR
    Creator([Creator Wallet]) -->|launch / launchQuoted + 0.01 OKB fee| Factory[DirectLaunchFactory]
    Factory -->|CREATE2 fixed 1B ERC-20, 0 tax| Token[LaunchpadToken]
    Factory -->|create & initialize 1% pool + full-supply mint| Pool[Uniswap V3 1% Pool]
    Pool -->|LP NFT minted directly to| Locker[LpLocker<br/>Permanent Lock]
    Locker -->|collectFees| Router[FeeRouter<br/>70 / 10 / 20 Split]
    Trader([Trader]) -->|optional 0-5% immutable tax swaps| Tax[TaxRouter]
    Tax -->|tax share| Router
    Tax -->|net swap| Pool
    Router -->|70% Creator Share<br/>default| CreatorClaim([Creator Fee Recipient])
    Router -->|70% Creator Share<br/>100% binary toggle| DivPool[HolderDividendPool<br/>CREATE2 Clone via HolderDividendFactory]
    DivPool -->|V1.5 auto rounds + claim fallback| Holders([Token Holders])
    Router -->|10% Treasury| Treasury([PlatformTreasury])
    Router -->|20% Buyback & Burn| Buyback[pendingBuybackOKB / Quote<br/>mainToken unset & unlocked]
```

### Core Launch & Fee Flow
1. **Token Minting (`DirectLaunchFactory._launch` → `LaunchpadToken`):** Deploys a deterministic CREATE2 `LaunchpadToken` with an immutable `1,000,000,000` (`MAX_SUPPLY`) supply, zero transfer tax, no pause, and no post-deployment mint authority.
2. **Liquidity Provisioning (`DirectLaunchFactory._launch`):** Creates and initializes a 1% (`10_000`) Uniswap V3 pool against any of the 29 allowlisted quote assets using `LaunchMath.singleSidedRange` (or fixed WOKB preset ranges), mints a single-sided full-supply LP position directly to `LpLocker`, and burns any leftover dust.
3. **Permanent LP Locking (`LpLocker.lockPosition`):** Records the LP NFT owned by `LpLocker`. `LpLocker` contains no withdrawal, decrease-liquidity, rescue, or NFT transfer function.
4. **Fee Collection & Routing (`LpLocker.collectFees` & `TaxRouter` → `FeeRouter`):** Anyone can trigger `LpLocker.collectFees`, which collects accrued 1% V3 fees (on V1.5 Holder Dividends tokens, only the token's dividend pool can collect; anyone can instead call the pool's `syncRewards()`, which collects the fees), swaps token-side fees into the quote asset, and routes them into `FeeRouter`. Optional immutable launch taxes (`0–5%`, hard-capped at `500` bps) route through `TaxRouter` into `FeeRouter`.
5. **Exact 70 / 10 / 20 Split & Holder Dividends (`FeeRouter` → `HolderDividendPool`):** `FeeRouter` allocates `10%` to `PlatformTreasury`, `20%` to buyback-and-burn (`pendingBuybackOKB` / `pendingBuybackQuote`, accumulating while `mainToken` is unset), and the exact remainder (`70%` + any floor-division dust) to the launch's `feeRecipient`. Setting `feeRecipient` to a token's deterministic `HolderDividendPool` clone routes 100% of that 70% creator share to token holders (on V1.5 via automatic on-chain time-weighted rounds with full-exit forfeiture, automatic keeper payouts, and a `claim()` fallback; on V1.4 via staking).

---

## Protocol & Contract Map

Every core Solidity contract, library, and planned V2 Uniswap V4 hook is directly inspectable below:

### V1 Core Contracts

Line counts in this table are for the V1.4 sources at commit [`2d3f7ad`](https://github.com/Okpadokx/okpad/commit/2d3f7ad). The current `contracts/src/` files are the V1.5 sources and have different line counts.

| Contract | Source | Lines | Key Responsibilities |
| --- | --- | ---: | --- |
| `DirectLaunchFactory` | [`contracts/src/DirectLaunchFactory.sol`](./contracts/src/DirectLaunchFactory.sol) | 474 | CREATE2 token deployment (`launch`, `launchQuoted`, `_launch`), 29-quote allowlist (`setQuote`), Uniswap V3 1% pool init & full-supply mint, optional dev buy (`_buyWithWokb`, `_buyWithQuote`), and immutable `0–500` bps tax registration |
| `LaunchpadToken` | [`contracts/src/LaunchpadToken.sol`](./contracts/src/LaunchpadToken.sol) | 16 | Fixed `1,000,000,000` supply `ERC20` + `ERC20Burnable` minted once in constructor; no owner, no mint function, no pause, no transfer tax |
| `LpLocker` | [`contracts/src/LpLocker.sol`](./contracts/src/LpLocker.sol) | 426 | Permanent Uniswap V3 LP NFT vault (`onERC721Received`, `lockPosition`) with no withdraw/decrease/transfer path; permissionless `collectFees` / `collectFeesForToken` (V1.5 Holder Dividends tokens: only the token's dividend pool, via `syncRewards()`) swaps token-side fees to quote under an adaptive TWAP floor and forwards to `FeeRouter`; authorized chunked `swapPendingTokenFees` clears parked token-side fees |
| `FeeRouter` | [`contracts/src/FeeRouter.sol`](./contracts/src/FeeRouter.sol) | 356 | Exact `70 / 10 / 20` native OKB and ERC-20 quote fee splitting (`routeFee`, `routeFeeToken`), pull-based `nonReentrant` claims (`claimCreatorFees*`, `claimTreasuryFees*`; V1.5: `claimTreasuryFees*` are permissionless sweeps that always pay `platformTreasury`), one-shot `setWiring` / `setTaxRouter` / `setAndLockMainToken`, and executor-only `executeBuybackAndBurn*` (V1.4). V1.5 removes the executor path; anyone can trigger paced buybacks with `pokeBuyback()` and convert quote reserves with `convertQuoteToBuyback(address quote)`, and `claimTreasuryFees*` are permissionless treasury sweeps |
| `TaxRouter` | [`contracts/src/TaxRouter.sol`](./contracts/src/TaxRouter.sol) | 152 | Optional immutable `0–5%` launch-tax swap router (`buyWithOkb`, `buyWithQuote`, `sellForQuote`) reading `extraTaxBpsOf` from `DirectLaunchFactory` and forwarding taxes to `FeeRouter` |
| `HolderDividendFactory` | [`contracts/src/HolderDividendFactory.sol`](./contracts/src/HolderDividendFactory.sol) | 73 | Deterministic CREATE2 `Clones` factory (`predictPool`, `deployPool`, `ensurePool` on V1.4; on V1.5 only `deployPoolForLaunch`, callable by the launch factory) deploying per-token `HolderDividendPool` vaults so 100% of the 70% creator share can be routed to holders before launch |
| `HolderDividendPool` | [`contracts/src/HolderDividendPool.sol`](./contracts/src/HolderDividendPool.sol) | 408 | V1.4 (superseded): per-token staking & multi-asset dividend distributor. **V1.5:** rewritten for automatic no-staking on-chain time-weighted rounds (`onTokenTransfer`, `syncRewards`, `batchClaimFor`, `claim`, `roundInfo`/`roundWeight`/`roundCount`), full-exit forfeiture, and 90-day expiry on undeliverable payouts |
| `LaunchpadTokenDeployer` *(V1.5)* | `contracts/src/LaunchpadTokenDeployer.sol` | 47 | Extracted CREATE2 deployer (`setFactory`, `predict`, `deploy`) moving `LaunchpadToken` creation bytecode out of `DirectLaunchFactory` for EIP-170 size headroom |
| `LaunchMath` | [`contracts/src/libraries/LaunchMath.sol`](./contracts/src/libraries/LaunchMath.sol) | 123 | Pure Uniswap V3 `sqrtPriceX96`, tick-spacing alignment, and `singleSidedRange` math for arbitrary quote decimals and starting market-cap presets |

### V2 Uniswap V4 Hooks (Source-Only — Not Deployed to Mainnet)

| Contract | Source | Lines | Key Responsibilities |
| --- | --- | ---: | --- |
| `OKPadV2Hook` | [`contracts/src/v2/OKPadV2Hook.sol`](./contracts/src/v2/OKPadV2Hook.sol) | 922 | Native Uniswap V4 hook (`beforeInitialize`, `beforeRemoveLiquidity`, `beforeSwap`, `afterSwap`): permanent LP lock, selectable linear anti-snipe fee decay (`Off` / `3s` / `20s` / `60s`), up to 32 snipe-exempt wallets, anti-MEV same-block throttle, split buy/sell tax (`<= 500` bps each), balance-delta `depositAndAccrueFee`, and permissionless Holder Dividends settlement |
| `OKPadV2Factory` | [`contracts/src/v2/OKPadV2Factory.sol`](./contracts/src/v2/OKPadV2Factory.sol) | 220 | V4 pool registration & initialization (`registerAndInitializePool`), optional immutable/editable metadata profile (`updateMetadataURI`), and CREATE2 hook-flag salt mining (`predictHookAddress`, `findHookSalt`) |

### Interfaces

- V1 interfaces: [`contracts/src/interfaces/`](./contracts/src/interfaces/) (`IDirectLaunchFactory`, `IFeeRouter`, `ILpLocker`, `ITaxRouter`, `IHolderDividendFactory`, `IHolderDividendPool`, `uniswap/IUniswapV3.sol`)
- V2 interfaces: [`contracts/src/v2/interfaces/`](./contracts/src/v2/interfaces/) (`IOKPadV2Factory`, `IOKPadV2Hook`, `IV4PoolManagerMinimal`)

---

## Live V1.5 Mainnet (196) Verified Contracts

All 7 V1.5 core contracts are **Sourcify exact-match** verified on X Layer Mainnet (`196`). All have an exact match for creation and runtime bytecode, except the `HolderDividendPool` implementation, which was created inside the `HolderDividendFactory` constructor and has an exact runtime match. V1.4 is superseded; its addresses are recorded in [`docs/V1_4_MAINNET_VERIFICATION.md`](./docs/V1_4_MAINNET_VERIFICATION.md).

| Contract | Address | Sourcify Verification | Explorer |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529` | [Exact Match](https://repo.sourcify.dev/196/0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529) | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529) |
| `LaunchpadTokenDeployer` | `0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189` | [Exact Match](https://repo.sourcify.dev/196/0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189) | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189) |
| `FeeRouter` | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` | [Exact Match](https://repo.sourcify.dev/196/0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a) | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a) |
| `LpLocker` | `0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060` | [Exact Match](https://repo.sourcify.dev/196/0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060) | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060) |
| `TaxRouter` | `0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621` | [Exact Match](https://repo.sourcify.dev/196/0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621) | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621) |
| `HolderDividendFactory` | `0x874383527c3d2a4284F0CeC661631B8ef2452661` | [Exact Match](https://repo.sourcify.dev/196/0x874383527c3d2a4284F0CeC661631B8ef2452661) | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x874383527c3d2a4284F0CeC661631B8ef2452661) |
| `HolderDividendPool` (impl) | `0xFA7d22B5df7Da9250552715D381dcBd3F4710a33` | [Exact Match](https://repo.sourcify.dev/196/0xFA7d22B5df7Da9250552715D381dcBd3F4710a33) | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xFA7d22B5df7Da9250552715D381dcBd3F4710a33) |
| `PlatformTreasury` | `0x3679a78B588e75877017875Da74ea62ea966239A` | EOA / Treasury | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x3679a78B588e75877017875Da74ea62ea966239A) |

- **Launch Fee:** `0.01 OKB`
- **Pool Fee Tier:** `1%` (`10_000`), single-sided full-supply Uniswap V3 LP locked permanently in `LpLocker`
- **Fee Split:** `70%` creator (or 100% of that 70% to token holders via `HolderDividendPool`) · `10%` treasury · `20%` buyback & burn
- **Optional Immutable Tax:** `0%–5%` (`0..500` bps) via `TaxRouter`
- **Supported Quotes:** 29 live-verified assets on `DirectLaunchFactory` (`allowedQuoteCount() == 29`; see [`deployments/xlayer-196-quotes.json`](./deployments/xlayer-196-quotes.json) and [`docs/QUOTES.md`](./docs/QUOTES.md))
- **Main Token:** Unset (`0x0000...0000`, `mainTokenLocked = false`); 20% buyback share accumulates in `FeeRouter.pendingBuybackOKB` / `pendingBuybackQuote`

---

## Repository Layout

| Directory / File | Description |
| --- | --- |
| `contracts/` | Solidity V1 & V2 contracts, Foundry unit/fuzz/invariant/fork suites, git submodules (`forge-std`, `openzeppelin-contracts`), and `.gas-snapshot` |
| `sdk/` | `@okpad/sdk` TypeScript SDK: verified V1.5 addresses, 29 quote assets, typed V1 & V2 ABIs, exact `70/10/20` & `sqrtPriceX96` math, Holder Dividends, Partner SDK, and unit tests |
| `mcp/` | `@okpad/mcp` Agent MCP server: JSON-RPC 2.0 over stdio with 9 tools for live X Layer Mainnet `196` reads, V2 fee/config checks, and unsigned transaction building (see [`mcp/README.md`](./mcp/README.md)) |
| `web/` | Next.js 15 frontend ([okpad.family](https://okpad.family)) with Privy auth, multi-quote launch flow, Holder Dividends UI, ABI sync check, and Playwright E2E scripts |
| `deployments/` | Machine-readable Mainnet `196` V1.5 deployment manifest, 29-quote registry, and live on-chain verification receipts |
| `scripts/` | Offline CI manifest/SDK/web parity checker (`check-manifests.mjs`), ABI exporter, RPC health check, and live Mainnet `196` RPC verifier (`verify-live-mainnet.mjs`) |
| `docs/` | Protocol specs and internal security reports: [`SECURITY_AUDIT_REPORT.md`](./docs/SECURITY_AUDIT_REPORT.md), [`SECURITY_REVIEW.md`](./docs/SECURITY_REVIEW.md), [`CONTRACTS.md`](./docs/CONTRACTS.md), [`FEES_AND_BUYBACK.md`](./docs/FEES_AND_BUYBACK.md), [`HOLDER_DIVIDENDS.md`](./docs/HOLDER_DIVIDENDS.md), [`QUOTES.md`](./docs/QUOTES.md), [`TESTING.md`](./docs/TESTING.md), [`DEPLOYMENT.md`](./docs/DEPLOYMENT.md), [`V2_SPEC.md`](./docs/V2_SPEC.md), [`PARTNER_SDK.md`](./docs/PARTNER_SDK.md), [`V1_1_UPGRADE_NOTES.md`](./docs/V1_1_UPGRADE_NOTES.md), [`MULTISIG_GOVERNANCE.md`](./docs/MULTISIG_GOVERNANCE.md), [`ECOSYSTEM_INTEGRATIONS.md`](./docs/ECOSYSTEM_INTEGRATIONS.md) |
| `keeper/` | Off-chain keeper for V1.5 automatic holder dividends, standard-token LP fee collection, and treasury fee sweeps (see [`keeper/README.md`](./keeper/README.md)) |
| `indexer/` | X Layer Mainnet `196` event schema, indexer config from V1.5 deployment block `79809137`, and log handlers |
| `abis/` | Full JSON ABIs exported from compiled V1.5 contracts |

---

## Live Mainnet (196) Verified Test Launches

### Historical V1.4 (superseded)

| Symbol | Token Address | Pool | LP NFT |
| --- | --- | --- | --- |
| `V14STD` | `0x43D04e777669482C51401BF3305a585F4839e4a0` | `0xd09DD4B15445e0feCae3b0E912352Db09a499a94` | `#99915` (locked) |

This is an internal verification launch and is hidden from the public Explore and Leaderboard feeds.

Transaction receipts and verification results are in [`docs/V1_4_MAINNET_VERIFICATION.md`](./docs/V1_4_MAINNET_VERIFICATION.md).

### Historical V1.3 (superseded)

| Symbol | Token Address | Pool | LP NFT |
| --- | --- | --- | --- |
| `V13STD` | `0x345a50c1178CCc90A9F484f56B153f0651C5B0D0` | `0x3559fC86e291266E366Cc342384Fb283cb42bd31` | `#99742` (locked) |
| `V13DIV` | `0x76E11840bE7d1aFA94e8cf9A11F868402e989CaB` | `0xba5fd1Be37C5c02bECbC783A23282a7Be48560D2` | `#99743` (locked) |

Receipts: [`docs/V1_3_MAINNET_VERIFICATION.md`](./docs/V1_3_MAINNET_VERIFICATION.md).

### Historical V1.2 (superseded)

| Symbol | Token Address | Pool | LP NFT |
| --- | --- | --- | --- |
| `V12TEST` | `0xE18e7D6b3f0B981Dc5640f6171a7f51915199320` | `0x1ad8C9A76d01b87208b506Bd73701648AD788A1e` | `#98923` (locked) |
| `V12DIV` | `0x3cB07Ddfd7356B0bD32341f3D44B5a3a43Ef54c8` | `0x3df9EeC8FfE935a09dD73964B86CF197a075bE38` | `#98932` (locked) |

Receipts: [`docs/V1_2_MAINNET_VERIFICATION.md`](./docs/V1_2_MAINNET_VERIFICATION.md).

### Historical V1 (superseded)

These six test tokens were launched on the earlier V1 deployment. Their receipts are archived in [`deployments/xlayer-196-live-tests.json`](./deployments/xlayer-196-live-tests.json).

| Symbol | Preset | Extra Tax | Token Address | LP NFT |
| --- | --- | --- | --- | --- |
| `OKTEST` | 32 OKB | 0% | `0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F` | `#97322` (locked) |
| `OKTEST2` | 32 OKB | 0% | `0xfBe8A51CB0E69461F220350CA68895a4B94a1A76` | `#97486` (locked) |
| `OKTAX1` | 32 OKB | 1% | `0xa16212393AA7C060fb468999bafF4f9fF3d8EC78` | `#97487` (locked) |
| `OKTAX2` | 100 OKB | 2% | `0x049F4c038F6F9D813Bfcffa6E63f656318072526` | `#97488` (locked) |
| `OKRECIP` | 32 OKB | 0% (custom recipient) | `0xB751991bdcf4e8244bf24D047Ca280051C83d8b6` | `#97489` (locked) |
| `OKTAX3` | 200 OKB | 3% | `0x28130bD14797Ae344988b454aD489382fB7c0267` | `#97490` (locked) |

---

## Reproducible Verification

The commands below start from the repository root. Each parenthesized command runs in a subshell and leaves the current directory unchanged.

```bash
# 0. Initialize git submodules (forge-std and openzeppelin-contracts)
git submodule update --init --recursive

# 1. Foundry unit, fuzz (1,000+ runs), stateful invariant, and fork tests
(cd contracts && forge build --sizes && forge test --fuzz-runs 1000)

# 2. Offline Foundry CI suite (no RPC required)
(cd contracts && forge test --no-match-path "*Fork*" -vv)

# 3. Foundry line / statement / branch / function coverage summary
(cd contracts && forge coverage --ir-minimum --report summary)

# 4. TypeScript SDK typecheck and unit tests
(cd sdk && npm ci && npm run typecheck && npm test)

# 5. Agent MCP server build and tests
(cd mcp && npm ci && npm test)

# 6. Offline manifest / SDK / web parity check
node scripts/check-manifests.mjs

# 7. Live X Layer Mainnet (196) on-chain RPC check
node scripts/verify-live-mainnet.mjs

# 8. Web ABI sync and production build
(cd web && npm ci && node scripts/check-abi.mjs && npm run build)
```

---

## Roadmap: Planned (V2)

V2 contracts live in [`contracts/src/v2/`](./contracts/src/v2/) and are **not deployed to Mainnet**. See [`docs/V2_SPEC.md`](./docs/V2_SPEC.md) and [`docs/V2_ARCHITECTURE.md`](./docs/V2_ARCHITECTURE.md).

- Native Uniswap V4 Hook launchpad architecture targeting X Layer Mainnet `196` `PoolManager`
- Selectable linear anti-snipe fee decay (`Off`, `3s`, `20s`, `60s`) and snipe-exempt wallets (max 32)
- Modular hook toggles: `antiMev`, `autoBurn`, `deepenLp`, and optional split buy/sell tax (`<= 500` bps each)

---

## Security, Audits & Adversarial Testing

OKPad has had **no independent third-party audit yet**. The security reviews and reports in this repository are internal.

Full ledger: [`docs/SECURITY_AUDIT_REPORT.md`](./docs/SECURITY_AUDIT_REPORT.md).

| Area | Verified result | Where to check |
| --- | --- | --- |
| Foundry tests | **237 non-fork passed** across **28** suites (**0 failed**, **0 skipped**), plus **32 X Layer fork tests** across **9** suites, on `main` at v1.7.0 | [`docs/AUDIT_READINESS_REPORT.md`](./docs/AUDIT_READINESS_REPORT.md) |
| Fuzzing | **22** fuzz tests × **1,000** runs = **22,000** inputs, 0 failures | [`contracts/foundry.toml`](./contracts/foundry.toml) |
| Stateful invariants | **7** suites, **65,536** randomized calls, all passed | [`contracts/test/`](./contracts/test/) |
| Live Mainnet `196` fork tests | **32** tests across 9 fork suites (run separately from CI; pass/fail results are recorded per run), including the V1.3/V1.4 mainnet fork rehearsal (5 tests: 29 quotes x 2 orderings, atomic dividend launch, buybacks, fee collection, parked-fee recovery) and the legacy V1.2 live-address suites | [`contracts/test/`](./contracts/test/) and [`contracts/test/V1_2LiveForkVerification.t.sol`](./contracts/test/V1_2LiveForkVerification.t.sol) |
| Adversarial drain audit | **16** attack tests + **1** invariant suite passed (LP lock escape, reentrancy, malicious recipients, dividend slot exhaustion, factory griefing) | [`contracts/test/AdversarialDrainAudit.t.sol`](./contracts/test/AdversarialDrainAudit.t.sol) |
| Slither `0.11.6` | **2** reviewed High false positives; any other High or Critical finding fails CI | [`contracts/slither-reviewed.json`](./contracts/slither-reviewed.json) |
| V1.1 fixes | `FeeRouter` WOKB `receive()`, `LpLocker` TWAP/`minQuoteOut`, buyback `ZeroMinOut()` ([#65](https://github.com/Okpadokx/okpad/pull/65)); `HolderDividendPool` slot reservation ([#66](https://github.com/Okpadokx/okpad/pull/66)) | [`docs/V1_1_UPGRADE_NOTES.md`](./docs/V1_1_UPGRADE_NOTES.md) |
| Wallet approvals | `Multicall3` is used only for `readContract` reads; ERC-20 approvals go to `SwapRouter02`, `TaxRouter`, `DirectLaunchFactory`, or `HolderDividendPool` | [`docs/SECURITY_AUDIT_REPORT.md`](./docs/SECURITY_AUDIT_REPORT.md) |

## Security, Contributing & License

OKPad has had **no independent third-party audit yet**.

- Security & coverage report: [`docs/SECURITY_AUDIT_REPORT.md`](./docs/SECURITY_AUDIT_REPORT.md)
- Internal security review & V2 remediations: [`docs/SECURITY_REVIEW.md`](./docs/SECURITY_REVIEW.md)
- Architecture overview: [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- Vulnerability disclosure: [`SECURITY.md`](./SECURITY.md)
- Contributing guide: [`CONTRIBUTING.md`](./CONTRIBUTING.md)
- Changelog: [`CHANGELOG.md`](./CHANGELOG.md)
- License: [MIT](./LICENSE)
