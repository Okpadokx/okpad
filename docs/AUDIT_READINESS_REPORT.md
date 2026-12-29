# OKPad Protocol — Security Hardening & Audit Readiness Report

> **Audit status:** There has been **no independent third-party audit yet**. This document records internal security review and testing by the OKPad team.

- **Repository:** `Okpadokx/okpad`
- **Branch / Baseline:** `main` at v1.7.0 (OKPad V1.4 contracts). Test counts below were executed on this revision.
- **Target Network:** X Layer Mainnet (Chain ID `196`, V1.5 deployed at block `79,809,137`)
- **Compiler & Tooling:** Solc `0.8.33` (`contracts/foundry.toml`), Foundry, Slither, Node.js `20+`
- **Date:** December 28, 2026

> **Internal Testing:**  
> Internal unit tests, stateless fuzzing, stateful invariant suites, Mainnet fork tests, and Slither static analysis provide strong regression and invariant coverage. This document is prepared to make the repository transparent, reproducible, and immediately reviewable.

---

## Scope & Live Deployed Contracts (X Layer Mainnet `196`, V1.5)

The addresses below are the live V1.5 contracts. V1.4 is superseded. All six are **Sourcify exact-match** verified for runtime bytecode, and the five directly deployed contracts are also exact matches for creation bytecode. All are immutable (non-upgradeable). The line counts and test results in this report are from the earlier baseline named above.

| Contract | Source File | Lines | Live V1.5 Mainnet `196` Address | Sourcify Verification |
| --- | --- | ---: | --- | --- |
| `DirectLaunchFactory` | `contracts/src/DirectLaunchFactory.sol` | 474 | `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529` | [Exact Match](https://repo.sourcify.dev/196/0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529) |
| `FeeRouter` | `contracts/src/FeeRouter.sol` | 356 | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` | [Exact Match](https://repo.sourcify.dev/196/0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a) |
| `LpLocker` | `contracts/src/LpLocker.sol` | 426 | `0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060` | [Exact Match](https://repo.sourcify.dev/196/0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060) |
| `TaxRouter` | `contracts/src/TaxRouter.sol` | 152 | `0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621` | [Exact Match](https://repo.sourcify.dev/196/0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621) |
| `HolderDividendFactory` | `contracts/src/HolderDividendFactory.sol` | 73 | `0x874383527c3d2a4284F0CeC661631B8ef2452661` | [Exact Match](https://repo.sourcify.dev/196/0x874383527c3d2a4284F0CeC661631B8ef2452661) |
| `HolderDividendPool` (impl) | `contracts/src/HolderDividendPool.sol` | 408 | `0xFA7d22B5df7Da9250552715D381dcBd3F4710a33` | [Exact Match](https://repo.sourcify.dev/196/0xFA7d22B5df7Da9250552715D381dcBd3F4710a33) |
| `LaunchpadToken` (deployed per launch) | `contracts/src/LaunchpadToken.sol` | 16 | Deployed via CREATE2 per token | Verified via factory |
| `LaunchMath` (library) | `contracts/src/libraries/LaunchMath.sol` | 123 | Compiled into `DirectLaunchFactory` / `LpLocker` | Verified via caller |

**Source-Only / Not Deployed to Mainnet `196`:**
- `contracts/src/v2/OKPadV2Hook.sol` (922 lines) & `contracts/src/v2/OKPadV2Factory.sol` (220 lines) — Uniswap V4 hook prototype; **not deployed to mainnet**.
- `contracts/src/ReferralVault.sol` (182 lines) — on-chain referral accounting contract; **not deployed to mainnet**.
- Off-chain packages: `web/` (Next.js frontend & API routes), `sdk/` (`@okpad/sdk`), `cli/` (`@okpad/cli`), `mcp/` (`@okpad/mcp`), and `indexer/` (`@okpad/indexer`).

---

## Findings Taxonomy

To avoid ambiguity for independent reviewers, every item in this report is explicitly classified into one of four categories:

1. **Confirmed Vulnerabilities:** Reproducible defects verified via failing PoCs or execution traces and remediated in code.
2. **Potential Vulnerabilities:** Architectural, operational, or external-dependency risks that could become exploitable under specific operational or market conditions.
3. **Code Quality Improvements:** Non-exploitable hardening, documentation parity, and defense-in-depth cleanups.
4. **Recommendations:** Governance, operational, and pre-V2 steps requiring human/organizational action rather than code-only patches.

---

## 1 & 2. All Vulnerabilities Identified & Severity Classification

| ID | Category | Severity | Component | Summary | Status |
| --- | --- | --- | --- | --- | --- |
| **OKP-01** | Confirmed Vulnerability | **High** | `FeeRouter.sol` | Missing `receive()` handler caused `WOKB.withdraw()` to revert inside `executeBuybackAndBurnQuote`, trapping the 20% buyback share for ERC-20-quoted launches. | **Fixed** (PR #65, `975b26e`, fixed in V1.1, included in the superseded V1.4) |
| **OKP-02** | Confirmed Vulnerability | **Medium** | `LpLocker.sol` | `_swapTokenFees` passed `amountOutMinimum: 0` to Uniswap V3 `SwapRouter02`, exposing permissionless `collectFees` calls to MEV sandwich extraction. | **Fixed** (PR #65, `975b26e`, fixed in V1.1, included in the superseded V1.4) |
| **OKP-03** | Confirmed Vulnerability | **Medium** | `FeeRouter.sol` | Permissionless `executeBuybackAndBurn` and `executeBuybackAndBurnQuote` accepted `minTokensOut == 0`, allowing zero-output sandwich attacks on buybacks. | **Fixed** (PR #65, `975b26e`, fixed in V1.1, included in the superseded V1.4) |
| **OKP-04** | Confirmed Vulnerability | **Medium** | `HolderDividendPool.sol` | Attacker could fill all `MAX_REWARD_ASSETS = 8` slots with arbitrary quote tokens before the launch token's primary ERC-20 quote was tracked, griefing dividend distribution. | **Fixed** (PR #66, `010b273`, fixed in V1.1, included in the superseded V1.4) |
| **OKP-05** | Confirmed Vulnerability | **Medium** | `v2/OKPadV2Hook.sol` (undeployed) | Pre-mainnet V2 hook defects: phantom accounting/double-counting, spoofable router attribution, 6-decimal quote anti-MEV cap scaling, and incompatible V1 `HolderDividendPool` wiring. | **Fixed in V2 source** (`OKPadV2SecurityFixes.t.sol`, undeployed) |
| **OKP-06** | Potential Vulnerability | **Medium** | Governance / Owner EOA | Ownable V1.4 contracts (`DirectLaunchFactory`, `FeeRouter`, `LpLocker`) are currently owned by a single deployer EOA rather than a multisig + timelock. See [`docs/MULTISIG_GOVERNANCE.md`](./MULTISIG_GOVERNANCE.md) for the exact Safe + `TimelockController` runbook. | **Open** (Operational — runbook ready in [`MULTISIG_GOVERNANCE.md`](./MULTISIG_GOVERNANCE.md)) |
| **OKP-07** | Potential Vulnerability | **Low** | `LpLocker.sol` & External V3 Pools | On brand-new pools with `< 60s` of Uniswap V3 oracle history, the TWAP floor is unavailable. V1.3 removed the zero-minimum swap fallback: token-side fees are parked in `pendingTokenFees` instead of being swapped without a floor, and authorized collectors can clear them in chunks with `swapPendingTokenFees`. Thin external quote pools also increase swap slippage. | **Mitigated in V1.3** (3 thin xStocks removed in V1.1 PR #65; zero-minimum fallback removed and parked-fee recovery added in V1.3) |
| **OKP-08** | Potential Vulnerability | **Low** | `web/app/api/` | `/api/comments` and `/api/referrals/codes` fall back to ephemeral in-memory storage when Upstash/KV env vars are absent; `/api/rpc` sliding-window IP rate limiter is per-instance in serverless deployments. | **Open** (Operational — configure Upstash/KV & edge WAF) |
| **OKP-09** | Potential Vulnerability | **Informational** | `FeeRouter.sol` | `mainToken` is currently unset (`address(0)`, `mainTokenLocked == false`). Until locked via one-shot `setAndLockMainToken`, 20% buyback allocations accrue in `pendingBuybackOKB` / `pendingBuybackQuote`. | **Open by Design** (Pending platform token launch) |
| **OKP-10** | Code Quality Improvement | **Informational** | Docs & Manifests | Stale V1 addresses, stale 32-quote references, stale 15-quote `docs/DEPLOYMENT.md`, and outdated point-in-time test counts across repository docs. | **Fixed** (This PR) |

---

## 3. Exact Affected Files & Functions

| ID | File Path | Exact Function(s) / Line Reference |
| --- | --- | --- |
| **OKP-01** | `contracts/src/FeeRouter.sol` | `receive()` (L353), `executeBuybackAndBurnQuote(address quote, uint256 amountIn, bytes path, uint256 minWokbOut, uint256 minTokensOut)` (L254), `_buyMainAndBurn(uint256 amount, uint256 minTokensOut)` (L304) |
| **OKP-02** | `contracts/src/LpLocker.sol` | `collectFees(uint256 tokenId)` (L147), `collectFees(uint256 tokenId, uint256 minQuoteOut)` (L152), `collectFeesForToken(address token)` (L134), `collectFeesForToken(address token, uint256 minQuoteOut)` (L140), `_twapMinQuoteOut(address token, address quote, uint256 amountIn)` (L288), `_swapTokenFees(address token, address quote, uint256 amount, uint256 minQuoteOut, bool strict)` (L383) |
| **OKP-03** | `contracts/src/FeeRouter.sol` | `executeBuybackAndBurn(uint256 amountIn, uint256 minTokensOut)` (L236), `executeBuybackAndBurnQuote(address quote, uint256 amountIn, bytes path, uint256 minWokbOut, uint256 minTokensOut)` (L254) |
| **OKP-04** | `contracts/src/HolderDividendPool.sol` | `_ensureTrackedQuote(address asset)` (L347), `_tryTrackLaunchQuote()` (L356), `_hasPrimaryQuoteTracked()` (L375), `_trackAssetWithPriority(address asset, bool isPrimary)` (L400) |
| **OKP-05** | `contracts/src/v2/OKPadV2Hook.sol` | `registerPool(RegisterPoolParams calldata params)` (L176), `registerPoolWithAntiSniper(...)` (L181), `_beforeSwap`, `_afterSwap`, `claimCreatorFees(PoolId poolId, address asset)` (L546) |
| **OKP-06** | `contracts/src/DirectLaunchFactory.sol`, `contracts/src/FeeRouter.sol` | `DirectLaunchFactory.setLaunchFeeOKB` (L153), `DirectLaunchFactory.setQuote` (L158), `FeeRouter.setAndLockMainToken` (L224), `Ownable.transferOwnership` |
| **OKP-07** | `contracts/src/LpLocker.sol`, `contracts/script/DeployMainnet.s.sol` | `LpLocker._twapMinQuoteOut` (L288), `DeployMainnet._configureQuotes` |
| **OKP-08** | `web/app/api/comments/route.ts`, `web/app/api/referrals/codes/route.ts`, `web/app/api/rpc/route.ts` | `GET` / `POST` handlers and `SlidingWindowIpRateLimiter` |
| **OKP-09** | `contracts/src/FeeRouter.sol` | `setAndLockMainToken(address _mainToken)` (L224) |

---

## 4 & 5. Technical Explanations & How Each Issue Was Fixed

### OKP-01 — `FeeRouter` ERC-20 Buyback WOKB Unwrap Revert (Confirmed — High — Fixed)
- **Technical Explanation:** When executing an ERC-20 quote buyback, `FeeRouter.executeBuybackAndBurnQuote` swaps the accrued quote balance into `WOKB` and calls `IWOKB(wokb).withdraw(wokbOut)` to obtain native OKB before invoking `_buyMainAndBurn`. In historical V1, `FeeRouter` lacked a `receive() external payable` function, causing `WOKB.withdraw` to revert unconditionally and permanently trapping the 20% buyback share of any ERC-20-quoted launch. (No user funds were lost in V1 because all 6 V1 test launches used WOKB.)
- **Fix (PR #65, `975b26e`):** Added `error OnlyWokb();` and a WOKB-restricted `receive() external payable` handler that accepts native OKB **only** when `msg.sender == wokb` and reverts with `OnlyWokb()` for any other sender. The fix is included in the live V1.5 `FeeRouter` (`0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a`).

### OKP-02 — `LpLocker` Zero-Slippage Token Fee Swap (Confirmed — Medium — Fixed)
- **Technical Explanation:** `LpLocker._swapTokenFees` previously invoked Uniswap V3 `SwapRouter02.exactInputSingle` with `amountOutMinimum: 0`. Because `collectFees` is permissionless, an MEV searcher could sandwich the token-side fee swap, depressing the pool price and extracting nearly 100% of the token-side trading fees. (Locked LP NFT principal itself could never be withdrawn.)
- **Fix (PR #65, `975b26e`):**
  - Added 5-minute Uniswap V3 TWAP floor calculation (`TWAP_WINDOW = 300`, `MAX_SLIPPAGE_BPS = 500`, i.e. 5% max slippage) in `_twapMinQuoteOut` using `IUniswapV3Pool.observe([300, 0])` and `LaunchMath.getSqrtRatioAtTick` + OpenZeppelin `Math.mulDiv`.
  - Preserved backward-compatible 1-arg `collectFees(tokenId)` / `collectFeesForToken(token)` and added explicit-slippage 2-arg overloads `collectFees(tokenId, minQuoteOut)` / `collectFeesForToken(token, minQuoteOut)`.
  - Enforces `effectiveMinOut = max(minQuoteOut, twapMin)`. Explicit `minQuoteOut > 0` calls strictly revert with `Slippage()`; permissionless 1-arg calls catch swap reverts cleanly and preserve `tokenFees` in `pendingTokenFees[token]` for later collection.

### OKP-03 — `FeeRouter` Zero-`minTokensOut` Buyback Sandwich Vector (Confirmed — Medium — Fixed)
- **Technical Explanation:** `executeBuybackAndBurn(uint256 minTokensOut)` and `executeBuybackAndBurnQuote(address quote, uint256 minTokensOut)` are permissionless and previously allowed `minTokensOut == 0`, letting an attacker trigger a buyback inside a sandwich bundle with zero minimum output.
- **Fix (PR #65, `975b26e`):** Added `error ZeroMinOut();` and enforced `if (minTokensOut == 0) revert ZeroMinOut();` at the start of both buyback entry points.

### OKP-04 — `HolderDividendPool` Reward-Asset Slot Exhaustion Griefing (Confirmed — Medium — Fixed)
- **Technical Explanation:** `HolderDividendPool` caps tracked ERC-20 reward assets at `MAX_REWARD_ASSETS = 8` to bound `claimAll()` and `_checkpointAll()` gas. Before PR #66, an attacker could route dust in 8 unrelated allowlisted quote tokens through `FeeRouter` to occupy all 8 slots before the launch token's primary ERC-20 quote was tracked, preventing stakers from tracking/claiming their primary quote rewards.
- **Fix (PR #66, `010b273`):** Added `_hasPrimaryQuoteTracked()` and `_trackAssetWithPriority(address asset, bool isPrimary)` so non-primary ERC-20 assets can occupy at most `MAX_REWARD_ASSETS - 1` (7) slots until the launch token's primary ERC-20 quote is tracked, permanently reserving the 8th slot for the primary quote.

### OKP-05 — Pre-Mainnet V2 Hook Security Fixes (Confirmed — Medium — Fixed in Undeployed V2 Source)
- **Technical Explanation:** Four defects were identified during internal review of the undeployed Uniswap V4 hook (`contracts/src/v2/OKPadV2Hook.sol`): phantom fee accounting/double-counting, spoofable router attribution for swap callers, 6-decimal quote precision bug in anti-MEV max swap cap, and missing guard against wiring an incompatible V1 `HolderDividendPool`.
- **Fix:** Remediated in `contracts/src/v2/OKPadV2Hook.sol` and regression-tested in `contracts/test/v2/OKPadV2SecurityFixes.t.sol` (`Fix4A`–`Fix4D`). V2 remains **undeployed**.

### OKP-06 through OKP-09 — Potential Vulnerabilities & Open Items
- **OKP-06 (Single-EOA Owner):** Owner cannot steal locked LP NFTs, mint tokens, alter the 70/10/20 split, or re-wire locked `FeeRouter`/`LpLocker` references. However, owner can still adjust `launchFeeOKB`, add/disable quotes via `setQuote`, and execute the one-shot `FeeRouter.setAndLockMainToken`. **Recommendation:** Transfer ownership of all 3 ownable V1.4 contracts (`DirectLaunchFactory`, `FeeRouter`, `LpLocker`) to a hardware-backed Safe multisig + OpenZeppelin `TimelockController` following [`docs/MULTISIG_GOVERNANCE.md`](./MULTISIG_GOVERNANCE.md) before high-TVL usage.
- **OKP-07 (Nascent Pool TWAP & External Quote Liquidity):** In V1.1, 3 thin xStock quotes (`wHOODx`, `wCOINx`, `wAMZNx`) with very thin stablecoin-side liquidity (`wHOODx` and `wCOINx` held only a few dollars; `wAMZNx` held about 601 USDG) were removed, leaving 29 liquid quote pairs. In V1.3, a newly launched pool uses an adaptive TWAP window of `[60s, 300s]`. While the pool has `< 60s` of oracle history the TWAP floor is unavailable, and token-side fees are parked in `pendingTokenFees` rather than swapped without a floor; authorized collectors (`creator`, `feeRecipient`, `owner`) can later clear them in chunks with `swapPendingTokenFees(token, amountIn, minQuoteOut)` once TWAP is available; in V1.4, while TWAP is unavailable, only `owner()` may swap them.
- **OKP-08 (Off-Chain Web Storage & Rate Limiter):** When `KV_REST_API_URL`/`UPSTASH_REDIS_REST_URL` are unset, comments and custom referral codes fall back to ephemeral in-memory storage. `/api/rpc` strictly whitelists read-only JSON-RPC methods and enforces body/log bounds, but its sliding-window IP limiter is per-instance. **Recommendation:** Configure persistent Upstash/KV credentials and edge WAF rate limits in production.
- **OKP-09 (`mainToken` Unset):** `FeeRouter.mainToken() == address(0)` and `mainTokenLocked() == false` intentionally until the OKPad platform token launches. Until locked, 20% buyback shares accumulate safely in `FeeRouter`.

---

## 6. Security Tests Added

All security regressions and adversarial scenarios are checked into `contracts/test/`:

- **`contracts/test/OKPadV1_1SecurityFixes.t.sol` (8 tests):**
  - `test_FeeRouter_ReceiveAcceptsWokbUnwrap`
  - `test_FeeRouter_ReceiveRejectsDirectOKBFromStranger`
  - `test_FeeRouter_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken`
  - `test_FeeRouter_ExecuteBuybackAndBurn_RevertsOnZeroMinOut`
  - `test_FeeRouter_ExecuteBuybackAndBurnQuote_RevertsOnZeroMinOut`
  - `test_LpLocker_CollectFees_ExplicitMinQuoteOutEnforced`
  - `test_LpLocker_CollectFees_TwapFloorBlocksSandwich`
  - `test_LpLocker_CollectFees_TwapFloorPassesWhenFairPrice`
- **`contracts/test/AdversarialDrainAudit.t.sol` (16 unit/fuzz tests + stateful invariants):**
  - `test_LpLockEscape_OwnerCreatorAttackerCannotExtractNft`
  - `test_LpLockEscape_SpoofedTokenIdAndNonFactoryLockRejected`
  - `test_MaliciousFeeRecipient_RevertingReceiveCannotDoSCollectRouteOrSwap`
  - `test_MaliciousFeeRecipient_GasGriefingCannotDoSProtocol`
  - `test_DividendPool_PatchBlocksMaxRewardAssetsSlotExhaustionGriefing`
  - `test_DividendPool_FlashLoanSameBlockUnstakeAndLateStakerBlocked`
  - `test_DividendPool_FirstDepositorOneWeiInflationBlocked`
  - `test_DividendPool_ReentrancyOnClaimStakeUnstakeBlocked`
  - `test_DividendPool_ImplementationLockedAndCreate2FrontRunHarmless`
  - `test_DividendPool_ZeroStakedFeesTrackedNotStranded`
  - `test_TaxRouter_StrandedFundsCannotBeDrained`
  - `test_TaxRouter_ReentrancyOnSellForQuoteBlocked`
  - `test_Factory_PoolPreInitAtExtremePriceRevertsWithoutFundLoss`
  - `test_Factory_LaunchFeeAndInputValidationStrict`
  - `testFuzz_FeeRouterSplitConservation`, `testFuzz_HolderDividendConservation`
  - `invariant_AllLpNftsForeverOwnedByLocker`, `invariant_FeeRouterSolvencyAndExactSplit`, `invariant_DividendPoolSolvencyAndStakeConservation`
- **`contracts/test/OKPadV1_1MainnetFork.t.sol` (1 live Mainnet `196` fork test):** End-to-end proof on forked X Layer Mainnet `196` covering `USDC -> WOKB -> withdraw() -> FeeRouter.receive() -> mainToken burn`, `Slippage()`, `ZeroMinOut()`, `OnlyWokb()`, and 29-quote registry.
- **`contracts/test/EdgeCaseAdversarial.t.sol` (30 tests)** & **`contracts/test/OKPadSecurityEdgeCases.t.sol` (18 tests):** Dust conservation, boundary ticks, rounding, reentrancy, and access-control edge cases.
- **`contracts/test/v2/OKPadV2SecurityFixes.t.sol` (4 tests):** `test_Fix4A_NoPhantomAccountingOrDoubleCounting`, `test_Fix4B_TrustedRouterAttribution_And_AntiSpoof`, `test_Fix4C_AntiMevMaxSwapCap_SixDecimalQuoteAccuracy`, `test_Fix4D_GuardAgainstIncompatibleV1HolderDividendPool`.

---

## 7. Tests Executed (v1.7.0 baseline on `main`)

Executed locally on `main` at v1.7.0 (Foundry `1.10.1`, Solc `0.8.33`, Node.js) before publishing this reconciliation. These are internal engineering results.

### 7.1 Foundry Non-Fork Suite (`cd contracts && forge test --no-match-path "*Fork*" --summary`)
**Result: `237` passed, `0` failed, `0` skipped across `28` test suites.** This is the command CI runs in `Contracts (Foundry)`.

| Test Suite | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| `AdversarialDrainAuditTest` | 16 | 0 | 0 |
| `AdversarialProtocolInvariantTest` | 1 | 0 | 0 |
| `AuditEconomicHardeningTest` | 14 | 0 | 0 |
| `EdgeCaseAdversarialTest` | 30 | 0 | 0 |
| `FeeRouterTest` | 12 | 0 | 0 |
| `FeeRouterInvariantTest` | 1 | 0 | 0 |
| `GasBenchmarks` | 14 | 0 | 0 |
| `GasBenchmarksV2Hook` | 6 | 0 | 0 |
| `InvariantProtocolTest` | 1 | 0 | 0 |
| `OKPadFeeRouterTest` | 8 | 0 | 0 |
| `OKPadHolderDividendsTest` | 10 | 0 | 0 |
| `OKPadHolderDividendsInvariantTest` | 1 | 0 | 0 |
| `OKPadInvariantTest` | 1 | 0 | 0 |
| `OKPadLpLockerTest` | 6 | 0 | 0 |
| `OKPadQuoteRegistryTest` | 6 | 0 | 0 |
| `OKPadReferralVaultTest` | 26 | 0 | 0 |
| `OKPadReferralVaultInvariantTest` | 1 | 0 | 0 |
| `OKPadSecurityEdgeCasesTest` | 18 | 0 | 0 |
| `OKPadTaxRouterTest` | 6 | 0 | 0 |
| `OKPadV1_1SecurityFixesTest` | 8 | 0 | 0 |
| `OKPadV2AntiSniperTest` | 11 | 0 | 0 |
| `OKPadV2HookTest` | 10 | 0 | 0 |
| `OKPadV2InvariantTest` | 1 | 0 | 0 |
| `OKPadV2SecurityFixesTest` | 4 | 0 | 0 |
| `V1_2SecurityHardeningPassTest` | 9 | 0 | 0 |
| `V1_3SecurityFixesTest` | 8 | 0 | 0 |
| `V1_4InternalReviewRegressionsTest` | 5 | 0 | 0 |
| `V1_4TwapEnforcementTest` | 3 | 0 | 0 |
| **Total (Non-Fork)** | **237** | **0** | **0** |

Breakdown of the `237` non-fork tests:
- **Unit / scenario / gas tests:** `208`
- **Stateless fuzz tests:** `22` (20 named `testFuzz_*`, plus `test_ExactSplitZeroDustFuzz` and `test_SplitRoundingFuzzConservesEveryWei`), each at `1,000` runs (`foundry.toml`), `22,000` fuzz inputs, 0 failures.
- **Stateful invariant suites:** `7` suites (`AdversarialProtocolInvariantTest`, `FeeRouterInvariantTest`, `InvariantProtocolTest`, `OKPadHolderDividendsInvariantTest`, `OKPadInvariantTest`, `OKPadReferralVaultInvariantTest`, `OKPadV2InvariantTest`) covering `23` invariant properties. Six ran `128` runs x `64` depth = `8,192` calls each; `InvariantProtocolTest` ran `256` runs = `16,384` calls. Total `65,536` invariant calls, all passed.

### 7.2 Foundry Including Live X Layer Fork Suites (`cd contracts && forge test --summary`)
**Non-fork result above plus the `32` fork tests in `9` suites (`269` tests across `37` suites when the fork suites are included).**

The `32` additional tests are fork tests in `9` suites, run against the public X Layer RPC `https://rpc.xlayer.tech`:
- `XLayerMainnetForkTest` (8 tests)
- `MultiQuoteTaxForkTest` (7 tests)
- `V1_1LiveForkVerification` (4 tests)
- `V1_2LiveForkVerificationTest` (2 tests)
- `V1_2AllQuotesForkMatrixTest` (2 tests — 88 launches on the superseded live V1.2 contracts across all 29 quotes × 2 orderings + 3 presets on extreme-decimal quotes)
- `V1_3MainnetForkRehearsalTest` (5 tests — deploys the V1.4 contracts on a Mainnet 196 fork: 29 quotes × 2 orderings, atomic dividend launch, buybacks, fee collection, parked-fee recovery)
- `OKPadV2ForkTest` (2 tests)
- `OKPadHolderDividendsForkTest` (1 test)
- `OKPadV1_1MainnetForkTest` (1 test)

CI excludes `*Fork*` paths, so the CI Foundry job reports the `237` non-fork result.

### 7.3 JS / TypeScript Packages & Integrity Checks
**Result: `239` passed, `1` skipped (optional live CLI RPC test, enabled with `OKPAD_CLI_LIVE=1`), `0` failed.**

| Workspace / Check | Command | Passed | Failed | Skipped |
| --- | --- | ---: | ---: | ---: |
| Manifest & Quote Parity | `node scripts/check-manifests.mjs` | Pass | 0 | 0 |
| Frontend ABI parity | `cd web && node scripts/check-abi.mjs` | Pass | 0 | 0 |
| `@okpad/sdk` | `cd sdk && npm test` | 86 | 0 | 0 |
| `@okpad/cli` | `cd cli && npm test` | 46 | 0 | 1 |
| `@okpad/mcp` | `cd mcp && npm test` | 30 | 0 | 0 |
| `@okpad/indexer` | `cd indexer && npm test` | 35 | 0 | 0 |
| `web` security, market & feed visibility tests | `cd web && node --test test/*.test.mjs lib/__tests__/*.test.ts` | 42 | 0 | 0 |
| **Total JS/TS** | | **239** | **0** | **1** |

With `OKPAD_CLI_LIVE=1`, the CLI suite reports `47` passed, `0` skipped.

### 7.4 Dependency Audit (`npm audit`)
`npm audit --audit-level=high` exits `0` with `found 0 vulnerabilities` in all six workspaces: `web`, `sdk`, `cli`, `mcp`, `indexer`, `examples`.

The last `web` advisories were `10` High entries, all tracing to one root advisory, `GHSA-mrhx-c7xc-m3w5` (zod `<4.6.6`), through `zod@3.22.4` nested under `@reown/appkit-wallet@1.8.19`, which `@privy-io/react-auth@3.54.0` pulls in via `@walletconnect/ethereum-provider`. The other nine entries were parent packages flagged only because they depend on that package. `@privy-io/react-auth@3.54.0` and `@reown/appkit-wallet@2.0.0` are the latest published versions, and both still pin `zod@3.22.4`, so no upstream release removes it. The fix is a scoped npm override in `web/package.json`: `"@reown/appkit-wallet": { "zod": "4.6.7" }`.

Verification of that override: `npm ci` succeeds, `npm run build` succeeds, the web unit tests pass (`25/25`), and a headless Playwright check on the production build (`next start`, `http://localhost:3000`) loaded `/` with HTTP 200 on desktop (1440x900) and mobile (390x844). The `Connect` button rendered, and clicking it opened the Privy "Connect to OKPad" dialog with OKX Wallet, MetaMask, Phantom, Other wallets, and email/social login visible; "Other wallets" opened "Select your wallet". There were `0` console errors and `0` page errors. The `@reown/appkit-wallet` frame-message schemas (`frameEvent`, `appEvent`) returned the same `safeParse` results under zod `4.6.7` as under zod `3.22.4` for every sample tried.

`.github/workflows/security.yml` previously set `continue-on-error: true` on all six `npm audit` steps, so a High or Critical advisory could not fail the job. That flag is removed: every workspace now runs `npm audit --audit-level=high` and fails the job on any High or Critical advisory.

---

## 8. Remaining Unresolved Risks

1. **Single-EOA Ownership (`OKP-06`):** All ownable V1.4 contracts are currently controlled by a single deployer EOA. Compromise of that key could allow unauthorized `setQuote`, `setLaunchFeeOKB`, or one-shot `setAndLockMainToken` calls (though it cannot unlock LP NFTs, mint tokens, or steal already-credited creator/staker balances).
2. **External Uniswap V3 Liquidity & Nascent Pool TWAP (`OKP-07`):** `LpLocker` uses an adaptive `[60s, 300s]` TWAP window for automatic protection on `collectFees`. While a newly launched pool has `< 60s` of oracle history, token-side fees are parked in `pendingTokenFees` instead of being swapped without a floor, and authorized collectors can clear them later with `swapPendingTokenFees` once TWAP is available (while TWAP is unavailable, only `owner()` may swap them). External quote-to-WOKB liquidity depth for buybacks also depends on third-party market makers on X Layer.
3. **Off-Chain Serverless Storage & Rate Limiting (`OKP-08`):** Comments and custom referral codes require Upstash/Vercel KV env vars for durable persistence across cold starts; `/api/rpc` rate limits are enforced per serverless instance rather than globally across edge regions.
4. **Undeployed Contracts in Repository:** `contracts/src/v2/OKPadV2Hook.sol`, `contracts/src/v2/OKPadV2Factory.sol`, and `contracts/src/ReferralVault.sol` live in the repo but are **not deployed** on X Layer Mainnet `196`. They require a dedicated review before any deployment.

---

## 9. Known Limitations

- **Immutable V1.4 Bytecode:** Deployed V1.4 contracts have no proxy or upgrade mechanism. Any future contract-level change requires deploying a new versioned suite.
- **Standard ERC-20 Quotes Only:** `DirectLaunchFactory`, `FeeRouter`, `TaxRouter`, and `HolderDividendPool` assume standard ERC-20 quote tokens (no fee-on-transfer, rebasing, or ERC-777 callback quote tokens). All 29 allowlisted quotes are vetted by governance via `setQuote`.
- **Single-Sided 1% Fee Tier:** All V1.4 launches create a `10_000` (1%) Uniswap V3 pool with full `1,000,000,000` supply placed single-sided and permanently locked.
- **`HolderDividendPool` Asset Cap & V1-Only Tracking:** Each dividend pool tracks at most `MAX_REWARD_ASSETS = 8` ERC-20 assets (with the 8th slot reserved for the primary launch quote) plus native OKB, and `_ensureTrackedQuote` recognizes ERC-20 assets via the superseded V1.4 `FeeRouter` / `DirectLaunchFactory` only.
- **No Testnet `1952` Deployment:** Uniswap V3 core contracts used by OKPad are deployed on X Layer Mainnet `196` only; local integration testing uses Mainnet `196` forks.

---

## 10. Prioritized Security Review Areas

Reviewers of OKPad should prioritize the following subsystems in order:

1. **`LpLocker.sol` — TWAP Oracle Math, Fee Collection & Swap Paths:**
   - Verify `_twapMinQuoteOut` tick arithmetic, `LaunchMath.getSqrtRatioAtTick` overflow/precision bounds across 6-decimal and 18-decimal quotes, and behavior when `observe([300, 0])` reverts on low-cardinality or nascent pools.
   - Verify `pendingTokenFees[token]` accounting when `_swapTokenFees` catches a revert in non-strict (1-arg) mode vs strict (2-arg) mode, and confirm no permanent fee lock or reentrancy vector exists.
2. **`FeeRouter.sol` — Multi-Quote Accounting, `WOKB.withdraw()` & Buyback Mechanics:**
   - Verify exact 70/10/20 conservation across native OKB (`routeFee`) and ERC-20 quotes (`routeFeeToken`), including 1-wei dust inputs and `uint256` overflow boundaries.
   - Verify `executeBuybackAndBurnQuote` multi-hop path (`quote -> WOKB -> IWOKB.withdraw() -> receive() -> _buyMainAndBurn`), `OnlyWokb()` restriction on `receive()`, and `mainToken` one-shot lock invariants.
3. **`HolderDividendPool.sol` & `HolderDividendFactory.sol` — `1e27` Accumulator & Multi-Asset Sync:**
   - Verify `1e27` reward-per-share accumulator precision, rounding direction (favoring pool solvency), zero-staked-supply buffering, first-depositor / 1-wei inflation resistance, and `lastStakeBlock` flash-loan unstake protection.
   - Verify `_trackAssetWithPriority` slot reservation under adversarial multi-quote fee routing and `claimAll()` gas upper bound at `MAX_REWARD_ASSETS = 8`.
4. **`TaxRouter.sol` — Optional `0–500` bps Tax Routing & Slippage:**
   - Verify `buyWithOkb`, `buyWithQuote`, and `sellForQuote` tax calculation, approval lifecycle, refund/dust handling, and reentrancy resistance across 6- and 18-decimal quotes.
5. **`DirectLaunchFactory.sol` & `LaunchMath.sol` — CREATE2 Determinism & Pool Initialization:**
   - Verify CREATE2 salt derivation (`keccak256(abi.encode(creator, userSalt, creatorNonce[creator]))`), pre-initialized pool griefing resistance, `singleSidedRange` tick alignment (`tickSpacing = 200`), and dev-buy atomicity.
6. **`contracts/src/v2/OKPadV2Hook.sol` (Pre-Deployment Only):**
   - Full Uniswap V4 hook permission flags, `beforeSwap`/`afterSwap` delta accounting, anti-sniper decay curve, and 32-wallet exempt list before any V2 mainnet deployment is ever considered.
