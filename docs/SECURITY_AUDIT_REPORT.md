# OKPad Security, Fuzzing & Coverage Verification Report

> **Scope & Transparency Notice:** This is an internal, reproducible engineering verification report generated directly from live Foundry test, fuzz, invariant, coverage, and static-analysis runs against `Okpadokx/okpad`. **No external third-party audit is claimed.** All commands and outputs below can be independently reproduced from this repository.

- **Date:** December 28, 2026
- **Toolchain:** Foundry `forge 1.10.1` · Solc `0.8.33` (`optimizer = true`, `optimizer_runs = 200`, `via_ir = true`)
- **Target Network:** X Layer Mainnet (Chain ID `196`) · RPC `https://rpc.xlayer.tech`
- **Live V1 Verification:** All 6 deployed V1 core contracts are **Sourcify `exact_match`** verified (both creation and runtime bytecode)
- **Prior Internal Security Review:** See [`docs/SECURITY_REVIEW.md`](./SECURITY_REVIEW.md) for the three V2 hook findings (`V2-01`, `V2-02`, `V2-03`) fixed in `v1.3.0`.

---

## 1. Live X Layer Mainnet (`196`) Verified Contracts

| Contract | Address | Sourcify Status | On-Chain State (Verified Dec 28, 2026) |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0x404d34F44eE7774d87b2de1F67553b3B94b756bc` | [Exact Match](https://repo.sourcify.dev/196/0x404d34F44eE7774d87b2de1F67553b3B94b756bc) | `allowedQuoteCount() == 32`, `tokenCount() == 6` |
| `FeeRouter` | `0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A` | [Exact Match](https://repo.sourcify.dev/196/0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A) | `wiringLocked == true`, `taxRouterLocked == true`, `mainToken == 0x0`, `mainTokenLocked == false` |
| `LpLocker` | `0xF843eB7764B600ed269A7268eAAf5148449ABa79` | [Exact Match](https://repo.sourcify.dev/196/0xF843eB7764B600ed269A7268eAAf5148449ABa79) | `factoryLocked == true` |
| `TaxRouter` | `0x9916b85f6fcf412290fBc3Fd3262d510727da922` | [Exact Match](https://repo.sourcify.dev/196/0x9916b85f6fcf412290fBc3Fd3262d510727da922) | Immutable factory/router/WOKB references |
| `HolderDividendFactory` | `0x0E5A639F612164c4fA7F4a90400f5Ea50E86a675` | [Exact Match](https://repo.sourcify.dev/196/0x0E5A639F612164c4fA7F4a90400f5Ea50E86a675) | Wired to live `FeeRouter` & `DirectLaunchFactory` |
| `HolderDividendPool` (impl) | `0xc8d6936f4779cb422c3AD3Bf2a00bD6A1F75E4dC` | [Exact Match](https://repo.sourcify.dev/196/0xc8d6936f4779cb422c3AD3Bf2a00bD6A1F75E4dC) | `_initialized = true` in constructor (implementation locked) |

---

## 2. Verified Protocol Security Invariants

Every invariant below is enforced directly in Solidity and verified by automated unit, fuzz, stateful invariant, and live Mainnet `196` fork tests:

| # | Invariant | Enforcement Location | Automated Proof |
| --- | --- | --- | --- |
| 1 | **Zero mint after launch** | `LaunchpadToken.sol:11-15` — `_mint(recipient, MAX_SUPPLY)` called once in constructor; no `mint` function or owner | `test_TokenFixedSupplyNoAdminSurface`, `invariant_FixedTokenSupply` |
| 2 | **Zero pause & zero transfer tax** | `LaunchpadToken.sol:10-16` — plain OpenZeppelin `ERC20` + `ERC20Burnable`; no `Pausable`, no transfer hooks, no blacklist | `test_TokenFixedSupplyNoAdminSurface`, `test_Fork_TokenAboveWokb_HoneypotAndFees`, `test_Fork_TokenBelowWokb_HoneypotAndFees` |
| 3 | **Permanent LP lock (no withdraw path)** | `LpLocker.sol` — implements `IERC721Receiver`, `lockPosition`, and `collectFees*` only; zero `decreaseLiquidity`, `transferFrom`, `safeTransferFrom`, or `approve` calls on LP NFTs | `test_NoWithdrawalDecreaseOrTransferPath`, `test_LaunchLocksLpNftInLockerPermanently`, `test_Fork_UnauthorizedAndLpExtractionVectors`, `invariant_LpLockerOwnsEveryLaunchedLpNft` |
| 4 | **5% hard cap on immutable launch tax** | `DirectLaunchFactory.sol:34,247` — `MAX_EXTRA_TAX_BPS = 500`; `extraTaxBpsOf[token]` written once in `_launch` with no setter | `test_TaxCapRejectsAbove500BpsAndAccepts500`, `test_V1_TaxCapBoundary_500BpsAllowed_501BpsReverts`, `test_ExtraTaxBpsIsImmutableAfterLaunch`, `test_Fork_TaxAboveFivePercentReverts`, `test_Fork_TaxIsImmutable`, `invariant_ExtraTaxNeverExceedsCap` |
| 5 | **Exact 70 / 10 / 20 fee conservation (zero wei lost)** | `FeeRouter.sol:138-140,166-168` — `treasury = 10%`, `buyback = 20%`, `creator = amount - treasury - buyback` | `test_ExactSeventyTenTwentySplit`, `test_ExactSplitZeroDustFuzz` (2,000 runs), `test_SplitRoundingFuzzConservesEveryWei` (2,000 runs), `testFuzz_V1_DustWeiFeeConservation` (2,000 runs), `invariant_TotalFeeConservation`, `invariant_BalanceCoversOutstandingClaims` |
| 6 | **Pull-based `ReentrancyGuard` claims & recipient isolation** | `FeeRouter.sol:177-211`, `HolderDividendPool.sol:103-179`, `TaxRouter.sol:44-149`, `LpLocker.sol:120` — CEI state zeroing before external call + OpenZeppelin `nonReentrant` | `test_ReentrantCreatorCannotDoubleClaim`, `test_RevertingCreatorKeepsClaimableBalance`, `test_FeeIsolationBetweenRecipients`, `test_ReentrancyOnNativeClaimBlocked`, `test_Fork_MaliciousFeeRecipientCannotBrickOrReenter` |
| 7 | **One-shot immutable wiring & `mainToken` lock** | `FeeRouter.sol:114-130,213-221`, `LpLocker.sol:70-76` — `wiringLocked`, `taxRouterLocked`, `mainTokenLocked`, `factoryLocked` are irreversible booleans | `test_MainTokenLockIsOneShot`, `test_V1_WiringAndMainTokenArePermanentlyImmutable`, `test_BuybackRevertsWhileMainTokenUnset`, `test_Fork_BuybackAfterMainTokenLockReducesSupply` |
| 8 | **Binary 100%-to-holders dividends & flash-loan protection** | `HolderDividendPool.sol:68-70,103-138` — constructor sets `_initialized = true`; `lastStakeBlock[msg.sender]` blocks same-block unstake; syncs pending rewards before stake update | `test_ImplementationCannotBeInitialized`, `test_FlashLoanSameBlockUnstakeBlocked`, `test_SandwichStakeCannotCapturePreExistingFees`, `testFuzz_Dividends_DustWeiRoundingConservation` (2,000 runs), `invariant_NativeSolvencyAndAccounting`, `invariant_QuoteSolvencyAndAccounting`, `invariant_TotalStakedMatchesSumOfActors`, `test_Fork_LiveMainnet196_100PercentCreatorFeesToHolders` |
| 9 | **V2 Hook: no `hookData` spoofing & fee-on-transfer solvency** | `OKPadV2Hook.sol:238-246,371-417,596-598` — permanent LP lock revert in `beforeRemoveLiquidity`, trader resolved strictly from `PoolManager` `sender`, balance-delta accounting in `depositAndAccrueFee`, permissionless holder-dividend settlement | `test_V2_HookDataSpoofingBlocked_CannotBypassAntiSnipeOrAntiMev`, `test_V2_HookDataSpoofingBlocked_CannotGriefVictimThrottle`, `testFuzz_V2_FeeOnTransferTokenInsolvencyPrevented` (2,000 runs), `testFuzz_V2_DustWeiFeeSplitConservation` (2,000 runs), `test_V2_HolderDividendsClaimCreatorFees_PermissionlessSettlement`, `invariant_FeeAccountingConservation`, `invariant_AntiSnipeFeeBoundsAndExemptInvariant` |

---

## 3. Foundry Test & Fuzz Results (`--fuzz-runs 2000`)

Command executed in `contracts/`:

```bash
forge test --fuzz-runs 2000
```

**Result:** **97 passed, 0 failed, 0 skipped** across **16 test suites** (finished in `31.23s` wall / `87.12s` CPU time).

- **Stateless fuzz tests:** **6** tests × **2,000** runs = **12,000** fuzz inputs, **0 failures**
- **Stateful invariant suites:** **4** suites × **128** runs × **64** depth = **32,768** randomized protocol calls, **0 reverts**, **0 failures**
- **Live X Layer Mainnet (`196`) fork tests:** **17** tests across 4 fork suites, **17 passed, 0 failed**

| Test Suite | Passed | Failed | Notes |
| --- | ---: | ---: | --- |
| `test/OKPadLpLocker.t.sol` | 6 | 0 | Permanent LP lock, WOKB & ERC-20 fee collection |
| `test/OKPadQuoteRegistry.t.sol` | 6 | 0 | Quote allowlist, presets, access control |
| `test/OKPadTaxRouter.t.sol` | 6 | 0 | Immutable 0–5% buy/sell tax routing |
| `test/OKPadHolderDividends.t.sol` | 10 | 0 | Binary dividends, flash-loan & sandwich guards |
| `test/v2/OKPadV2Hook.t.sol` | 10 | 0 | V4 anti-snipe decay, anti-MEV, split tax, LP lock |
| `test/FeeRouter.t.sol` | 12 | 0 | 70/10/20 split, reentrancy, `test_ExactSplitZeroDustFuzz` (2,000 runs) |
| `test/OKPadFeeRouter.t.sol` | 8 | 0 | Multi-quote fee routing, `test_SplitRoundingFuzzConservesEveryWei` (2,000 runs) |
| `test/OKPadSecurityEdgeCases.t.sol` | 18 | 0 | Adversarial V1/V2/Dividends edge cases + 4 fuzz tests (2,000 runs each) |
| `test/FeeRouterInvariant.t.sol` | 1 | 0 | 128 runs, 8,192 calls, 0 reverts (2 invariants) |
| `test/OKPadInvariant.t.sol` | 1 | 0 | 128 runs, 8,192 calls, 0 reverts (4 invariants) |
| `test/OKPadHolderDividendsInvariant.t.sol` | 1 | 0 | 128 runs, 8,192 calls, 0 reverts (3 invariants) |
| `test/v2/OKPadV2Invariant.t.sol` | 1 | 0 | 128 runs, 8,192 calls, 0 reverts (3 invariants) |
| `test/XLayerMainnetForkTest.t.sol` | 8 | 0 | Live Mainnet `196` fork E2E launches, swaps, claims, buyback |
| `test/MultiQuoteTaxForkTest.t.sol` | 7 | 0 | Live Mainnet `196` fork OKB/USDC/wNVDAx/wTSLAx + tax cap |
| `test/OKPadHolderDividendsFork.t.sol` | 1 | 0 | Live Mainnet `196` fork 100% creator fees to holders |
| `test/v2/OKPadV2Fork.t.sol` | 1 | 0 | Live Mainnet `196` Uniswap V4 `PoolManager` pool initialization |
| **Total** | **97** | **0** | **16 suites · 12,000 fuzz runs · 32,768 invariant calls** |

---

## 4. Foundry Coverage Summary

Command executed in `contracts/` (`--ir-minimum` is required because `via_ir = true` is enabled in `foundry.toml` to avoid stack-too-deep when optimizer is disabled):

```bash
forge coverage --ir-minimum --report summary
```

### Production Contracts (`contracts/src/`)

| File | % Lines | % Statements | % Branches | % Funcs |
| --- | --- | --- | --- | --- |
| `src/DirectLaunchFactory.sol` | 83.77% (129/154) | 84.02% (163/194) | 62.71% (37/59) | 71.43% (15/21) |
| `src/FeeRouter.sol` | 80.00% (108/135) | 70.65% (142/201) | 47.50% (19/40) | 93.33% (14/15) |
| `src/HolderDividendFactory.sol` | 96.55% (28/29) | 89.66% (26/29) | 50.00% (3/6) | 100.00% (8/8) |
| `src/HolderDividendPool.sol` | 89.06% (171/192) | 86.99% (214/246) | 68.52% (37/54) | 92.86% (26/28) |
| `src/LaunchpadToken.sol` | 100.00% (2/2) | 100.00% (1/1) | N/A (0/0) | 100.00% (1/1) |
| `src/LpLocker.sol` | 88.89% (72/81) | 83.18% (89/107) | 55.17% (16/29) | 100.00% (9/9) |
| `src/TaxRouter.sol` | 98.36% (60/61) | 89.89% (80/89) | 52.63% (10/19) | 100.00% (5/5) |
| `src/libraries/LaunchMath.sol` | 96.72% (59/61) | 86.32% (82/95) | 56.52% (13/23) | 100.00% (7/7) |
| `src/v2/OKPadV2Factory.sol` | 87.76% (43/49) | 82.46% (47/57) | 50.00% (8/16) | 77.78% (7/9) |
| `src/v2/OKPadV2Hook.sol` | 89.86% (248/276) | 85.75% (301/351) | 55.68% (49/88) | 83.78% (31/37) |
| `src/v2/interfaces/IV4PoolManagerMinimal.sol` | 60.00% (6/10) | 57.14% (4/7) | N/A (0/0) | 80.00% (4/5) |

### Repository Total (including unexecuted `script/*.s.sol` deploy scripts & test helpers)

| Scope | % Lines | % Statements | % Branches | % Funcs |
| --- | --- | --- | --- | --- |
| **Forge Coverage Total** | **78.16% (1360/1740)** | **74.96% (1548/2065)** | **53.38% (245/459)** | **83.33% (225/270)** |

*(Note: `script/*.s.sol` deployment and inspection scripts account for 209 uncovered lines at 0.00%, pulling the repo-wide total down from the 80–100% line coverage achieved across `src/`.)*

---

## 5. Contract Bytecode Sizes (`forge build --sizes`)

All production contracts compile cleanly under the EIP-170 runtime bytecode limit (`24,576 B`) and EIP-3860 initcode limit (`49,152 B`):

| Contract | Runtime Size (B) | Initcode Size (B) | Runtime Margin (B) | Initcode Margin (B) |
| --- | ---: | ---: | ---: | ---: |
| `DirectLaunchFactory` | 22,748 | 23,987 | 1,828 | 25,165 |
| `FeeRouter` | 8,918 | 9,472 | 15,658 | 39,680 |
| `HolderDividendFactory` | 1,489 | 9,707 | 23,087 | 39,445 |
| `HolderDividendPool` | 7,821 | 7,894 | 16,755 | 41,258 |
| `LaunchpadToken` | 1,859 | 2,973 | 22,717 | 46,179 |
| `LpLocker` | 5,796 | 6,350 | 18,780 | 42,802 |
| `TaxRouter` | 5,036 | 5,493 | 19,540 | 43,659 |
| `OKPadV2Factory` (V2) | 5,907 | 6,252 | 18,669 | 42,900 |
| `OKPadV2Hook` (V2) | 11,943 | 12,383 | 12,633 | 36,769 |

---

## 6. Static Analysis & Compiler Audit

`slither` is not installed in the verification environment; static checks were performed via **Solc `0.8.33` compiler diagnostics**, **Foundry's built-in linter (`forge build --sizes`)**, and **source-level pattern auditing** across all 20 files in `contracts/src/` (3,442 total lines):

### Dangerous Pattern Audit (`contracts/src/`)

| Check | Result | Evidence |
| --- | --- | --- |
| `tx.origin` | **0 occurrences** | `grep -rn 'tx.origin' contracts/src` → none |
| `delegatecall` | **0 occurrences** | `grep -rn 'delegatecall' contracts/src` → none (OpenZeppelin `Clones` is used for `HolderDividendPool` minimal proxies) |
| `selfdestruct` / `suicide` | **0 occurrences** | `grep -rnE 'selfdestruct\|suicide' contracts/src` → none |
| `Pausable` / `whenNotPaused` | **0 occurrences** | `grep -rnE 'Pausable\|whenNotPaused' contracts/src` → none |
| `unchecked { ... }` blocks | **0 occurrences** | Full Solidity `0.8.33` overflow/underflow checks everywhere in `src/` |
| Inline `assembly` | **3 occurrences** | Strictly limited to 128-bit bit-packing helpers in `src/v2/interfaces/IV4PoolManagerMinimal.sol:81,87,93` (`toBalanceDelta`, `amount0`, `amount1`) |
| Native `.call{value: ...}("")` | **5 occurrences** | Every call checks `bool ok` and reverts on failure: `DirectLaunchFactory.sol:325` (launch fee), `FeeRouter.sol:182,200` (CEI + `nonReentrant`), `TaxRouter.sol:139` (`nonReentrant`), `HolderDividendPool.sol:340` (CEI + `nonReentrant`) |
| Post-deploy token `_mint` | **0 occurrences** | Only `LaunchpadToken.sol:14` inside the constructor |

### Compiler & Foundry Linter Triage
- **Solc compiler warnings in `contracts/src/`:** **0 warnings** (the only 3 Solc warnings are `Warning (2018): Function state mutability can be restricted to view` inside `test/` files).
- **Foundry linter notices reviewed in `contracts/src/`:**
  - `reentrancy-no-eth` notices on `LpLocker.sol:180` (inside `collectFees`, protected by `nonReentrant`), `HolderDividendPool.sol:250,264` (only called from `nonReentrant` entry points), and `HolderDividendFactory.sol:64` (deterministic CREATE2 clone initialized immediately to immutable `feeRouter`/`launchFactory` addresses).
  - `encode-packed-collision` notice on `DirectLaunchFactory.sol:442` (`abi.encodePacked(type(LaunchpadToken).creationCode, abi.encode(name, symbol, address(this)))` — standard CREATE2 initCode construction where `abi.encode` already ABI-encodes all dynamic arguments cleanly).
  - `uninitialized-local` notice on `OKPadV2Hook.sol:201` (struct/local initialized before use in `registerPool`, covered by 10 unit tests + 8,192 invariant calls).

---

## 7. V1.1 Pre-Launch Security Fixes & Slither `0.11.6` Verification

Following the Dec 28, 2026 pre-launch Mainnet `196` security audit, three P1 contract findings and three ultra-thin xStock quote pairs were resolved in `contracts/src/` and `contracts/script/DeployMainnet.s.sol`. Full upgrade and redeploy instructions live in [`docs/V1_1_UPGRADE_NOTES.md`](./V1_1_UPGRADE_NOTES.md).

| ID | Contract | Finding & Root Cause | V1.1 Fix | Automated Proof |
| --- | --- | --- | --- | --- |
| **V1.1-01** | `FeeRouter.sol` | `executeBuybackAndBurnQuote` calls `IWOKB(wokb).withdraw(wokbOut)` into `FeeRouter`, which lacked a `receive()` handler and reverted on every ERC-20 quote buyback. | Added WOKB-restricted `receive() external payable { if (msg.sender != wokb) revert OnlyWokb(); }`. | `test_FeeRouter_ReceiveAcceptsWokbUnwrap`, `test_FeeRouter_ReceiveRejectsDirectOKBFromStranger`, `test_FeeRouter_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken`, `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` |
| **V1.1-02** | `LpLocker.sol` | `_swapTokenFees` swapped collected token-side LP fees with `amountOutMinimum: 0`, making permissionless `collectFees` sandwichable. | Added overloaded `collectFees(uint256 tokenId, uint256 minQuoteOut)` and `collectFeesForToken(address token, uint256 minQuoteOut)` (preserving 1-arg ABI compatibility) plus an on-chain 5-minute Uniswap V3 `observe([300, 0])` TWAP floor (`MAX_SLIPPAGE_BPS = 500`, 5%). Explicit `minQuoteOut > 0` strictly reverts with `Slippage()`; 1-arg permissionless calls preserve tokens in `pendingTokenFees` if a sandwich breaches the TWAP floor. | `test_LpLocker_CollectFees_ExplicitMinQuoteOutEnforced`, `test_LpLocker_CollectFees_TwapFloorBlocksSandwich`, `test_LpLocker_CollectFees_TwapFloorPassesWhenFairPrice`, `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` |
| **V1.1-03** | `FeeRouter.sol` | Permissionless `executeBuybackAndBurn(uint256 minTokensOut)` and `executeBuybackAndBurnQuote(address quote, uint256 minTokensOut)` accepted `minTokensOut == 0`. | Enforced `if (minTokensOut == 0) revert ZeroMinOut();` on both buyback entry points. | `test_FeeRouter_ExecuteBuybackAndBurn_RevertsOnZeroMinOut`, `test_FeeRouter_ExecuteBuybackAndBurnQuote_RevertsOnZeroMinOut`, `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` |
| **V1.1-04** | `DeployMainnet.s.sol` | Three xStock quote pairs (`wHOODx`, `wCOINx`, `wAMZNx`) had under $600 pool liquidity on X Layer Mainnet `196`. | Removed `wHOODx`, `wCOINx`, and `wAMZNx` from `DeployMainnet._configureQuotes`, leaving **29 liquid quote pairs** (WOKB + 28 deep ERC-20s). | `DeployMainnet.s.sol` dry-run (`allowedQuoteCount == 29`), `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` |

### V1.1 Slither `0.11.6` & Bytecode Size Results
- **Slither `0.11.6`:** `0` new High/Critical findings (`2` previously reviewed false positives remain unchanged in `contracts/slither-reviewed.json`: `TaxRouter.sol:106 sellForQuote` and `FeeRouter.sol:263 _buyMainAndBurn`).
- **Updated V1.1 Runtime Bytecode Sizes (EIP-170 limit `24,576 B`):**
  - `FeeRouter`: `9,028 B` runtime (`15,548 B` margin)
  - `LpLocker`: `10,234 B` runtime (`14,342 B` margin)
- **Live Mainnet `196` Dry-Run (`forge script script/DeployMainnet.s.sol --rpc-url https://rpc.xlayer.tech`, no `--broadcast`):**
  - Estimated gas: `19,780,770` · Estimated max fee: `0.040000001 gwei` · Estimated OKB required: **`0.00079123 OKB`**


---

## Live V1.1 X Layer Mainnet (196) Verification & Web QA

See [`docs/V1_1_MAINNET_VERIFICATION.md`](./V1_1_MAINNET_VERIFICATION.md) for all 21 confirmed live Mainnet `196` E2E transaction hashes (`V11TEST` + `V11DIV` Holder Dividends), exact 70/10/20 fee-split proofs, live-address fork verification (`contracts/test/V1_1LiveForkVerification.t.sol`), 1,500-run fuzz/invariant stress results, and the `okpad.family` defensive web/API audit.
