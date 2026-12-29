# OKPad Foundry Test Coverage

> **Historical V1.4 snapshot:** The coverage figures, test counts, and staking, treasury-claim, and reentrancy descriptions below describe the V1.4 contracts. On V1.5, treasury sweeps are permissionless and `HolderDividendPool` uses automatic time-weighted rounds instead of staking.

> **Point-in-Time Coverage Snapshot:** Line/branch percentages below were measured on `develop` at `173` tests (`20` suites). The current v1.7.0 baseline is **237 non-fork Foundry tests across 28 suites** (+ **32 X Layer fork tests** across **9** suites; **269** across **37** suites in total); see [`docs/AUDIT_READINESS_REPORT.md`](./AUDIT_READINESS_REPORT.md).

Verified locally with Foundry 1.10.1 against the `develop` branch plus the adversarial edge-case suite in
[`contracts/test/EdgeCaseAdversarial.t.sol`](../contracts/test/EdgeCaseAdversarial.t.sol). All runs are local:
no fork tests, no broadcasts, and no deployed contracts are touched.

## 1. Test Run

```bash
cd contracts
forge test --no-match-path "*Fork*"
```

Result: **173 passed, 0 failed, 0 skipped (173 total) across 20 suites.** The baseline on `develop` (2f5a1b3) before this
suite was 143 tests; the new suite adds 30.

### Breakdown by kind

| Kind | Tests | Notes |
|------|------:|-------|
| Unit | 124 | Deterministic scenario tests outside the adversarial suite |
| Fuzz | 13 | Fuzz tests outside the adversarial suite; the adversarial suite adds 1 more (`testFuzz_Dust_SplitNeverLosesWei`, 1,000 runs), for 14 fuzz tests overall |
| Invariant | 6 | Stateful invariant suites (`FeeRouterInvariant`, `OKPadInvariant`, `OKPadHolderDividendsInvariant`, `OKPadReferralVaultInvariant`, `OKPadV2Invariant`, `InvariantProtocol`) |
| Adversarial | 30 | New `EdgeCaseAdversarialTest` suite (29 unit + 1 fuzz) |
| **Total** | **173** | |

### Tests per suite

| Suite | Tests |
|-------|------:|
| `EdgeCaseAdversarial.t.sol` (new) | 30 |
| `OKPadReferralVault.t.sol` | 26 |
| `GasBenchmarks.t.sol` (2 suites) | 20 |
| `OKPadSecurityEdgeCases.t.sol` | 18 |
| `FeeRouter.t.sol` | 12 |
| `v2/OKPadV2AntiSniper.t.sol` | 11 |
| `OKPadHolderDividends.t.sol` | 10 |
| `v2/OKPadV2Hook.t.sol` | 10 |
| `v2/OKPadV2SecurityFixes.t.sol` | 4 |
| `OKPadFeeRouter.t.sol` | 8 |
| `OKPadLpLocker.t.sol` | 6 |
| `OKPadQuoteRegistry.t.sol` | 6 |
| `OKPadTaxRouter.t.sol` | 6 |
| 6 invariant suites | 6 |
| **Total** | **173** |

## 2. What the adversarial suite covers

| Area | Tests | What is verified |
|------|------:|------------------|
| Dust fee routing | 4 | Native and ERC-20 `routeFee` / `routeFeeToken` of 1, 2 and 9 units: no revert, creator + treasury + buyback equals the input, router balance equals the accounted buckets, creator claims every dust wei, buyback dust stays accounted. Plus a 1,000-run fuzz that the split never loses a wei, and zero-fee reverts. |
| Multi-staker dividend fairness | 7 | Staggered stake / sync / partial unstake / claim with 2, 3 and 5 stakers; late joiners get none of the earlier rewards; pro-rata shares within rounding; payouts never exceed rewards received; re-staking after a full exit keeps earlier accrued rewards but does not capture rewards earned while exited; rewards held while nobody is staked; same-block unstake guard; 6-decimal quote dividends. |
| Reentrancy | 4 | Malicious native receiver re-entering `claimCreatorFees`, `claimTreasuryFees` (as the treasury), and `HolderDividendPool.claim`; ERC-20 callback re-entering `claimCreatorFeesQuote`. Every re-entry reverts with `ReentrancyGuardReentrantCall` and each recipient is paid exactly once. |
| Multi-decimal quotes | 4 | 6-decimal (USDC-like), 8-decimal (WBTC-like) and 18-decimal quote tokens through `routeFeeToken`, `claimCreatorFeesQuote`, `claimTreasuryFeesQuote`, `LpLocker.collectFeesForToken`, and `TaxRouter` buys including zero-tax and dust buys; quote mismatch and WOKB-as-quote rejection. |
| Unauthorized callers / zero addresses | 5 | Non-owner admin calls, non-fee-source routing, non-treasury claims, recipient mismatch, unknown tokens, locked wiring, `LpLocker` factory-only paths, dividend pool re-initialization, `TaxRouter` unknown token / zero amount / wrong quote, zero-address constructors and setters. |
| ReferralVault | 6 | Self-referral rejection, zero referrer / zero trader rejection, unauthorized router, unbound-trader accrual (ERC-20 no-op, native revert), first-touch binding, circular referral rejection, multi-round multi-asset claim accounting, dust share rounding, direct native transfer disabled, admin access control. |

## 3. Coverage

The requested command `forge coverage --no-match-path "*Fork*" --report summary` does not compile on this
branch: Foundry disables the optimizer and `viaIR` for coverage, and `test/InvariantProtocol.t.sol`
(`ProtocolInvariantHandler`) then fails with "Stack too deep". Retrying with `--ir-minimum` fails on the same
contract. This is pre-existing on `develop` and is not caused by the new suite.

Two working variants were run instead.

### 3a. Full suite, project optimizer and viaIR kept

```bash
forge coverage --no-match-path "*Fork*" --report summary --keep-optimizer
```

All 173 tests run, including `InvariantProtocol`. Optimized builds can merge or drop some coverage items, so
these percentages read lower than unoptimized ones.

| File | Lines | Statements | Branches | Functions |
|------|------:|-----------:|---------:|----------:|
| `src/DirectLaunchFactory.sol` | 72.73% (112/154) | 70.62% (137/194) | 38.98% (23/59) | 61.90% (13/21) |
| `src/FeeRouter.sol` | 60.00% (81/135) | 55.22% (111/201) | 47.50% (19/40) | 86.67% (13/15) |
| `src/HolderDividendFactory.sol` | 82.76% (24/29) | 79.31% (23/29) | 66.67% (4/6) | 87.50% (7/8) |
| `src/HolderDividendPool.sol` | 81.77% (157/192) | 80.89% (199/246) | 61.11% (33/54) | 85.71% (24/28) |
| `src/LaunchpadToken.sol` | 0.00% (0/2) | 0.00% (0/1) | N/A (0/0) | 0.00% (0/1) |
| `src/LpLocker.sol` | 82.72% (67/81) | 79.44% (85/107) | 58.62% (17/29) | 100.00% (9/9) |
| `src/ReferralVault.sol` | 90.12% (73/81) | 82.11% (78/95) | 68.18% (15/22) | 100.00% (13/13) |
| `src/TaxRouter.sol` | 98.36% (60/61) | 89.89% (80/89) | 57.89% (11/19) | 100.00% (5/5) |
| `src/libraries/LaunchMath.sol` | 78.69% (48/61) | 71.58% (68/95) | 47.83% (11/23) | 100.00% (7/7) |
| `src/v2/OKPadV2Factory.sol` | 76.79% (43/56) | 71.88% (46/64) | 55.56% (10/18) | 72.73% (8/11) |
| `src/v2/OKPadV2Hook.sol` | 78.09% (303/388) | 76.88% (369/480) | 59.12% (81/137) | 82.98% (39/47) |
| `src/v2/interfaces/IV4PoolManagerMinimal.sol` | 70.00% (7/10) | 57.14% (4/7) | N/A (0/0) | 100.00% (5/5) |
| **`src/` subtotal** | **78.00% (975/1250)** | **74.63% (1200/1608)** | **55.04% (224/407)** | **84.12% (143/170)** |
| **Repository total (incl. `script/` and `test/`)** | **68.47% (1783/2604)** | **67.05% (2033/3032)** | **53.52% (357/667)** | **75.39% (291/386)** |

Change versus `develop` without the new suite, same command and flags:

| `src/` metric | Before | After |
|---------------|-------:|------:|
| Lines | 77.76% (972/1250) | 78.00% (975/1250) |
| Statements | 74.19% (1193/1608) | 74.63% (1200/1608) |
| Branches | 53.32% (217/407) | 55.04% (224/407) |
| Functions | 84.12% (143/170) | 84.12% (143/170) |

Per contract, the new suite raised `FeeRouter` lines 80 -> 81 and branches 17 -> 19, `HolderDividendFactory`
statements 22 -> 23 and branches 3 -> 4, `HolderDividendPool` statements 198 -> 199 and branches 32 -> 33,
`LpLocker` lines 66 -> 67 and branches 16 -> 17, and `TaxRouter` lines 59 -> 60, statements 78 -> 80 and
branches 9 -> 11.

### 3b. Unoptimized mappings, `InvariantProtocol` skipped at build time

```bash
forge coverage --no-match-path "*Fork*" --report summary --ir-minimum --skip InvariantProtocol
```

| File | Lines | Statements | Branches | Functions |
|------|------:|-----------:|---------:|----------:|
| `src/DirectLaunchFactory.sol` | 78.57% (121/154) | 79.90% (155/194) | 57.63% (34/59) | 66.67% (14/21) |
| `src/FeeRouter.sol` | 71.11% (96/135) | 65.67% (132/201) | 52.50% (21/40) | 86.67% (13/15) |
| `src/HolderDividendFactory.sol` | 96.55% (28/29) | 96.55% (28/29) | 83.33% (5/6) | 100.00% (8/8) |
| `src/HolderDividendPool.sol` | 89.06% (171/192) | 87.80% (216/246) | 72.22% (39/54) | 92.86% (26/28) |
| `src/LaunchpadToken.sol` | 100.00% (2/2) | 100.00% (1/1) | N/A (0/0) | 100.00% (1/1) |
| `src/LpLocker.sol` | 90.12% (73/81) | 85.05% (91/107) | 62.07% (18/29) | 100.00% (9/9) |
| `src/ReferralVault.sol` | 98.77% (80/81) | 93.68% (89/95) | 77.27% (17/22) | 100.00% (13/13) |
| `src/TaxRouter.sol` | 96.72% (59/61) | 89.89% (80/89) | 57.89% (11/19) | 100.00% (5/5) |
| `src/libraries/LaunchMath.sol` | 96.72% (59/61) | 86.32% (82/95) | 56.52% (13/23) | 100.00% (7/7) |
| `src/v2/OKPadV2Factory.sol` | 92.86% (52/56) | 85.94% (55/64) | 55.56% (10/18) | 90.91% (10/11) |
| `src/v2/OKPadV2Hook.sol` | 90.72% (352/388) | 87.71% (421/480) | 67.88% (93/137) | 87.23% (41/47) |
| `src/v2/interfaces/IV4PoolManagerMinimal.sol` | 70.00% (7/10) | 57.14% (4/7) | N/A (0/0) | 100.00% (5/5) |
| **`src/` subtotal** | **88.00% (1100/1250)** | **84.20% (1354/1608)** | **64.13% (261/407)** | **89.41% (152/170)** |
| **Repository total (incl. `script/` and `test/`)** | **75.63% (1732/2290)** | **73.23% (1920/2622)** | **59.18% (345/583)** | **83.24% (303/364)** |

Because `InvariantProtocol` is skipped here, paths only exercised by that suite are not counted.

`script/*.s.sol` deployment and inspection scripts are 0% covered and pull the repository totals down.
`src/LaunchpadToken.sol` shows 0% under the optimized build because its constructor is inlined by the optimizer.
