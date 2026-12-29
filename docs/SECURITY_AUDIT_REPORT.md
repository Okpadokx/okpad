# OKPad Security, Vulnerability & Adversarial Testing Report

> **Audit status:** There has been **no independent third-party audit yet**. This document records internal security review and testing by the OKPad team.

> **Audit Readiness Report:** For the structured 10-section security review report (with deployment addresses, confirmed vs. potential findings taxonomy, remaining unresolved risks, and prioritized review areas), see [`docs/AUDIT_READINESS_REPORT.md`](./security/internal-reviews.md).

> **Historical snapshot:** This report describes the superseded V1.4 contracts and their staking-based `HolderDividendPool`. References to staking, `lastStakeBlock`, multi-asset reward tracking, `deployPool` / `ensurePool`, removed tests, source line numbers, and the `contracts/src/` file and line counts are part of that V1.4 snapshot. For V1.5 automatic holder dividends, see [`HOLDER_DIVIDENDS.md`](./dividends.md) and round 6 of [`INTERNAL_REVIEW_HISTORY.md`](./security/internal-reviews.md).

> **Scope & Transparency Notice:** This is a reproducible internal engineering verification report generated from Foundry test, fuzz, invariant, fork, static-analysis, and source-review runs against `Okpadokx/okpad`. Every command below can be re-run from this repository.

- **Report date:** December 28, 2026
- **Source revision documented:** `main` at v1.7.0 (OKPad V1.4 contracts). Section 1 was re-executed on this revision. The dependency, CI, and documentation reconciliation after it changes no contract or test source.
- **Toolchain:** Foundry `forge 1.10.1` · Solc `0.8.33` (`optimizer = true`, `optimizer_runs = 200`, `via_ir = true`)
- **Target network:** X Layer Mainnet (Chain ID `196`) · RPC `https://rpc.xlayer.tech`
- **Deployment status:** OKPad V1.5 is live on X Layer Mainnet `196`. It was deployed on December 29, 2026 (blocks `79,809,137`–`79,809,277`), with 7/7 Sourcify v2 `exact_match` runtime bytecode. Verification receipts: [`docs/V1_5_MAINNET_VERIFICATION.md`](./v1-5-mainnet-verification.md). V1.4 (blocks `79,791,453`–`79,791,529`) is superseded; its receipts are in [`docs/V1_4_MAINNET_VERIFICATION.md`](./archive/v1-4-mainnet-verification.md).
- **Prior internal review:** [`docs/SECURITY_REVIEW.md`](./security/internal-reviews.md) covers the three V2 hook findings (`V2-01`, `V2-02`, `V2-03`) fixed in `v1.3.0`.

---

## 1. Test Suite Coverage Summary

Executed in `contracts/` on `main` at v1.7.0:

```bash
forge test --summary
forge test --no-match-path "*Fork*" --summary
```

**Result: `forge test --no-match-path "*Fork*" --summary` (the CI command) = 237 passed, 0 failed, 0 skipped, across 28 test suites. Including the 32 fork tests in 9 suites, the full suite is 269 tests across 37 suites.**

| Layer | Verified result |
| --- | --- |
| Foundry, all suites including forks | **269** tests in **37** suites (237 non-fork + 32 fork) |
| Foundry, non-fork (CI `Contracts (Foundry)`) | **237 passed, 0 failed, 0 skipped** in **28** suites |
| Unit / scenario / gas tests (non-fork) | **208** |
| Stateless fuzz tests | **22** fuzz tests x **1,000** runs each (`foundry.toml` `[profile.default.fuzz] runs = 1000`) = **22,000** fuzz inputs, 0 failures |
| Stateful invariant suites | **7** suites, **23** invariant properties. Six ran **128** runs x **64** depth = **8,192** calls each. `InvariantProtocolTest` ran **256** runs = **16,384** calls. Total **65,536** invariant calls. All 7 suites passed. |
| Live X Layer fork tests | **32** tests in **9** fork suites: `XLayerMainnetForkTest` (8), `MultiQuoteTaxForkTest` (7), `V1_3MainnetForkRehearsalTest` (5), `V1_1LiveForkVerification` (4), `V1_2LiveForkVerificationTest` (2), `V1_2AllQuotesForkMatrixTest` (2), `OKPadV2ForkTest` (2), `OKPadHolderDividendsForkTest` (1), `OKPadV1_1MainnetForkTest` (1) |
| JS/TS workspaces | **239 passed, 1 skipped, 0 failed**: SDK 86, CLI 46 (+1 optional live test skipped unless `OKPAD_CLI_LIVE=1`), MCP 30, indexer 35, web 42 |
| Dependency audit | `npm audit --audit-level=high`: **0** vulnerabilities in `web`, `sdk`, `cli`, `mcp`, `indexer`, `examples`. CI now fails on any High or Critical advisory (no `continue-on-error`). |
| Slither static analysis | CI job `Slither Static Analysis` (Slither `0.11.6`) fails on any High or Critical finding that is not listed in [`contracts/slither-reviewed.json`](../contracts/slither-reviewed.json). That file lists **2** reviewed High `arbitrary-send-eth` false positives: `TaxRouter.sellForQuote` and `FeeRouter._buyMainAndBurn`. Slither was not re-run for this documentation update. |
| Read-only Mainnet `196` verifier | CI job `Mainnet 196 On-Chain Verifier` runs `forge script script/VerifyMainnet196.s.sol` with no `--broadcast` and no private key, and requires `VerifyMainnet196 passed` plus at least **41** checks. |
| Frontend browser E2E | Playwright scripts [`web/scripts/e2e-ui.mjs`](../web/scripts/e2e-ui.mjs) and [`web/scripts/e2e-fork.mjs`](../web/scripts/e2e-fork.mjs) (`npm run test:e2e`). These are not GitHub Actions jobs. A separate headless Playwright check of the production web build confirmed the Privy Connect dialog opens on desktop and mobile with 0 console errors after the zod override (see [`AUDIT_READINESS_REPORT.md`](./security/internal-reviews.md) section 7.4). |
| Web unit tests in CI | `node --test test/rpc.test.mjs test/comments.test.mjs lib/__tests__/marketData.test.ts`, plus `node scripts/check-abi.mjs` and `npm run build`. |

Fuzz note: an older review, [`docs/SECURITY_REVIEW.md`](./security/internal-reviews.md), records a `--fuzz-runs 512` run. The current default in `contracts/foundry.toml` is **1,000** runs, and the runs documented here used that default.

### Suite-by-suite results (`forge test --summary`, `main` at v1.7.0)

| Test suite | File | Tests | Failed | Kind |
| --- | --- | ---: | ---: | --- |
| `AdversarialDrainAuditTest` | `test/AdversarialDrainAudit.t.sol` | 16 | 0 | unit / adversarial |
| `AdversarialProtocolInvariantTest` | `test/AdversarialDrainAudit.t.sol` | 1 | 0 | invariant |
| `AuditEconomicHardeningTest` | `test/AuditEconomicHardening.t.sol` | 14 | 0 | unit / fuzz / regression |
| `EdgeCaseAdversarialTest` | `test/EdgeCaseAdversarial.t.sol` | 30 | 0 | unit / fuzz / adversarial |
| `FeeRouterTest` | `test/FeeRouter.t.sol` | 12 | 0 | unit / fuzz |
| `FeeRouterInvariantTest` | `test/FeeRouterInvariant.t.sol` | 1 | 0 | invariant |
| `GasBenchmarks` | `test/GasBenchmarks.t.sol` | 14 | 0 | gas |
| `GasBenchmarksV2Hook` | `test/GasBenchmarks.t.sol` | 6 | 0 | gas |
| `InvariantProtocolTest` | `test/InvariantProtocol.t.sol` | 1 | 0 | invariant |
| `MultiQuoteTaxForkTest` | `test/MultiQuoteTaxForkTest.t.sol` | 7 | — | fork |
| `OKPadFeeRouterTest` | `test/OKPadFeeRouter.t.sol` | 8 | 0 | unit |
| `OKPadHolderDividendsTest` | `test/OKPadHolderDividends.t.sol` | 10 | 0 | unit / fuzz |
| `OKPadHolderDividendsForkTest` | `test/OKPadHolderDividendsFork.t.sol` | 1 | — | fork |
| `OKPadHolderDividendsInvariantTest` | `test/OKPadHolderDividendsInvariant.t.sol` | 1 | 0 | invariant |
| `OKPadInvariantTest` | `test/OKPadInvariant.t.sol` | 1 | 0 | invariant |
| `OKPadLpLockerTest` | `test/OKPadLpLocker.t.sol` | 6 | 0 | unit |
| `OKPadQuoteRegistryTest` | `test/OKPadQuoteRegistry.t.sol` | 6 | 0 | unit |
| `OKPadReferralVaultTest` | `test/OKPadReferralVault.t.sol` | 26 | 0 | unit / fuzz |
| `OKPadReferralVaultInvariantTest` | `test/OKPadReferralVaultInvariant.t.sol` | 1 | 0 | invariant |
| `OKPadSecurityEdgeCasesTest` | `test/OKPadSecurityEdgeCases.t.sol` | 18 | 0 | unit / fuzz |
| `OKPadTaxRouterTest` | `test/OKPadTaxRouter.t.sol` | 6 | 0 | unit |
| `OKPadV1_1MainnetForkTest` | `test/OKPadV1_1MainnetFork.t.sol` | 1 | — | fork |
| `OKPadV1_1SecurityFixesTest` | `test/OKPadV1_1SecurityFixes.t.sol` | 8 | 0 | unit / regression |
| `V1_1LiveForkVerification` | `test/V1_1LiveForkVerification.t.sol` | 4 | — | fork |
| `XLayerMainnetForkTest` | `test/XLayerMainnetForkTest.t.sol` | 8 | — | fork |
| `OKPadV2AntiSniperTest` | `test/v2/OKPadV2AntiSniper.t.sol` | 11 | 0 | unit / fuzz |
| `OKPadV2ForkTest` | `test/v2/OKPadV2Fork.t.sol` | 2 | — | fork |
| `OKPadV2HookTest` | `test/v2/OKPadV2Hook.t.sol` | 10 | 0 | unit / fuzz |
| `OKPadV2InvariantTest` | `test/v2/OKPadV2Invariant.t.sol` | 1 | 0 | invariant |
| `OKPadV2SecurityFixesTest` | `test/v2/OKPadV2SecurityFixes.t.sol` | 4 | 0 | unit / regression |
| `V1_2SecurityHardeningPassTest` | `contracts/test/V1_2SecurityHardeningPass.t.sol` | 9 | 0 | V1.2 fuzz & adversarial regression pass (4,000 fuzz runs) |
| `V1_2LiveForkVerificationTest` | `contracts/test/V1_2LiveForkVerification.t.sol` | 2 | — | Live V1.2 xBTC dual-ordering & PR #77 fork proofs (superseded V1.2 addresses) |
| `V1_2AllQuotesForkMatrixTest` | `contracts/test/V1_2AllQuotesForkMatrix.t.sol` | 2 | — | Live V1.2 29-quote × 2-ordering + 3-preset fork matrix (88 launches, superseded V1.2 addresses) |
| `V1_3SecurityFixesTest` | `contracts/test/V1_3SecurityFixes.t.sol` | 8 | 0 | V1.3 regression tests (executor-only buybacks, per-creator nonce, atomic dividends, TWAP fee collection, parked-fee recovery, NFT rejection) |
| `V1_3MainnetForkRehearsalTest` | `contracts/test/V1_3MainnetForkRehearsal.t.sol` | 5 | — | V1.4 Mainnet 196 fork rehearsal (29 quotes × 2 orderings, atomic dividends, buybacks, fee collection, parked-fee recovery) |
| `V1_4InternalReviewRegressionsTest` | `contracts/test/V1_4InternalReviewRegressions.t.sol` | 5 | 0 | Internal review regression scenarios adapted for CI (V1.2 → V1.3 → V1.4) |
| `V1_4TwapEnforcementTest` | `contracts/test/V1_4TwapEnforcement.t.sol` | 3 | 0 | V1.4 TWAP floor enforcement on all `LpLocker` fee swap paths |
| **Total** | **37 suites** | **269** | **0** (non-fork only) | 28 non-fork suites = 237 passed, 0 failed; 9 fork suites = 32 tests (not counted in the Failed column) |

The fork rows list the number of tests in each suite, not a pass count. The fork suites are run separately from CI, and their pass/fail results are recorded per run.

### CI checks

| Workflow | Job | What it proves |
| --- | --- | --- |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | Contracts (Foundry) | `forge test --no-match-path "*Fork*" -vv --summary` |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | SDK (@okpad/sdk) | SDK typecheck and tests, plus MCP, CLI, and indexer tests |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | Web (Next.js) | Web unit tests, ABI check, production build |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | Manifest & ABI Integrity | `node scripts/check-manifests.mjs` |
| [`.github/workflows/security.yml`](../.github/workflows/security.yml) | Fuzz & Invariant Suite | `forge test --no-match-path "*Fork*" --fuzz-runs 1000 -vv` |
| [`.github/workflows/security.yml`](../.github/workflows/security.yml) | Contract Sizes (EIP-170) | `forge build --sizes` |
| [`.github/workflows/security.yml`](../.github/workflows/security.yml) | Static Security Guard | No `tx.origin`, `selfdestruct`, or unguarded secrets in `contracts/src/` |
| [`.github/workflows/security.yml`](../.github/workflows/security.yml) | Dependency Audit (npm) | `npm audit --audit-level=high` for `sdk`, `web`, `cli`, `mcp`, `indexer`, and `examples`; any High or Critical advisory fails the job |
| [`.github/workflows/security.yml`](../.github/workflows/security.yml) | Slither Static Analysis | Slither `0.11.6`, gated by `contracts/slither-reviewed.json` |
| [`.github/workflows/security.yml`](../.github/workflows/security.yml) | Mainnet 196 On-Chain Verifier | Read-only `VerifyMainnet196.s.sol`, at least 41 checks |

---

## 2. Vulnerabilities Found & Fixed

Four contract issues were found and patched on December 28, 2026, plus one quote-allowlist hygiene change.

| ID | Contract | Issue | Fix | Regression proof | PR |
| --- | --- | --- | --- | --- | --- |
| **V1.1-01** | `FeeRouter` | ERC-20 quote buybacks reverted because `WOKB.withdraw` sent native OKB to a `FeeRouter` with no `receive()` | WOKB-only `receive()`; any other sender reverts `OnlyWokb()` | `test_FeeRouter_ReceiveAcceptsWokbUnwrap`, `test_FeeRouter_ReceiveRejectsDirectOKBFromStranger`, `test_FeeRouter_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken`, `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` | [#65](https://github.com/Okpadokx/okpad/pull/65) |
| **V1.1-02** | `LpLocker` | `collectFees` swapped token-side LP fees with `amountOutMinimum: 0`, so the permissionless call could be sandwiched | Explicit `minQuoteOut` overloads plus a 5-minute Uniswap V3 TWAP floor (`TWAP_WINDOW = 300`, `MAX_SLIPPAGE_BPS = 500`) | `test_LpLocker_CollectFees_ExplicitMinQuoteOutEnforced`, `test_LpLocker_CollectFees_TwapFloorBlocksSandwich`, `test_LpLocker_CollectFees_TwapFloorPassesWhenFairPrice` | [#65](https://github.com/Okpadokx/okpad/pull/65) |
| **V1.1-03** | `FeeRouter` | `executeBuybackAndBurn` and `executeBuybackAndBurnQuote` accepted `minTokensOut == 0` | `if (minTokensOut == 0) revert ZeroMinOut();` on both entry points | `test_FeeRouter_ExecuteBuybackAndBurn_RevertsOnZeroMinOut`, `test_FeeRouter_ExecuteBuybackAndBurnQuote_RevertsOnZeroMinOut` | [#65](https://github.com/Okpadokx/okpad/pull/65) |
| **V1.1-04** | `HolderDividendPool` | Secondary reward assets could fill all `MAX_REWARD_ASSETS` (8) slots and crowd out the launch token's primary ERC-20 quote | Reserve the last slot for the primary quote: secondary assets stop at `MAX_REWARD_ASSETS - 1` until the primary quote is tracked | `test_DividendPool_PatchBlocksMaxRewardAssetsSlotExhaustionGriefing` | [#66](https://github.com/Okpadokx/okpad/pull/66) |
| **V1.1-05** | `DeployMainnet.s.sol` | Three wrapped equity quotes had thin pool balances | Excluded `wHOODx`, `wCOINx`, and `wAMZNx`; the script configures 28 ERC-20 quotes, and WOKB is enabled in the factory constructor, for **29** quote pairs | `DeployMainnet._configureQuotes` (28 `setQuote` calls); fork test checks the three quotes are disabled | [#65](https://github.com/Okpadokx/okpad/pull/65) |

### V1.1-01 — `FeeRouter` missing `receive()` for WOKB unwrap

- **Attack / failure scenario:** `executeBuybackAndBurnQuote(address quote, uint256 minTokensOut)` swaps an ERC-20 quote balance into WOKB, then calls `IWOKB(wokb).withdraw(wokbOut)`. The unwrap sends native OKB back to `FeeRouter`.
- **Root cause:** V1 `FeeRouter` had no `receive()` or `fallback()`, so the native transfer reverted and the ERC-20 quote buyback could not complete.
- **Fix:** [`contracts/src/FeeRouter.sol`](../contracts/src/FeeRouter.sol) lines 333–335:

```solidity
receive() external payable {
    if (msg.sender != wokb) revert OnlyWokb();
}
```

- **Regression tests:** `test_FeeRouter_ReceiveAcceptsWokbUnwrap`, `test_FeeRouter_ReceiveRejectsDirectOKBFromStranger`, `test_FeeRouter_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` in [`contracts/test/OKPadV1_1SecurityFixes.t.sol`](../contracts/test/OKPadV1_1SecurityFixes.t.sol), and the live fork test `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` in [`contracts/test/OKPadV1_1MainnetFork.t.sol`](../contracts/test/OKPadV1_1MainnetFork.t.sol).

### V1.1-02 — `LpLocker.collectFees` zero-slippage sandwich risk

- **Attack / failure scenario:** Anyone can call `collectFees`. The collected token-side fees were swapped into the quote with `amountOutMinimum: 0`, so a searcher could move the pool price before the collection and back after it.
- **Root cause:** The swap had no minimum output and no price reference.
- **Fix:** [`contracts/src/LpLocker.sol`](../contracts/src/LpLocker.sol) keeps the 1-argument `collectFees(uint256 tokenId)` and `collectFeesForToken(address token)` and adds `collectFees(uint256 tokenId, uint256 minQuoteOut)` and `collectFeesForToken(address token, uint256 minQuoteOut)`. The swap floor is the stricter of the caller's `minQuoteOut` and a 5-minute TWAP floor from `observe([300, 0])`, allowing 5% (`MAX_SLIPPAGE_BPS = 500`). An explicit `minQuoteOut` that is not met reverts `Slippage()`. The 1-argument path keeps the token fees in `pendingTokenFees` when the TWAP floor is breached, instead of selling them into a manipulated price. If a new pool has less than 300 seconds of oracle history, the TWAP helper returns 0.
- **Regression tests:** `test_LpLocker_CollectFees_ExplicitMinQuoteOutEnforced`, `test_LpLocker_CollectFees_TwapFloorBlocksSandwich`, `test_LpLocker_CollectFees_TwapFloorPassesWhenFairPrice`.

### V1.1-03 — `FeeRouter` buyback accepted `minTokensOut == 0`

- **Attack / failure scenario:** Both buyback entry points are permissionless. A caller passing `minTokensOut == 0` gave the swap no slippage protection, so the buyback could be sandwiched.
- **Root cause:** No non-zero check on `minTokensOut`.
- **Fix:** `FeeRouter.sol` lines 228 and 242 revert `ZeroMinOut()` when `minTokensOut == 0`.
- **Regression tests:** `test_FeeRouter_ExecuteBuybackAndBurn_RevertsOnZeroMinOut`, `test_FeeRouter_ExecuteBuybackAndBurnQuote_RevertsOnZeroMinOut`.

### V1.1-04 — `HolderDividendPool` reward-asset slot exhaustion

- **Attack / failure scenario:** A victim pre-deploys a dividend pool for a token address they can predict. An attacker launches tokens against other allowlisted quotes with `feeRecipient` set to that pool, so secondary quote fees are tracked by the pool. `MAX_REWARD_ASSETS` is 8. If secondary assets filled every slot before the victim launched, the victim's primary quote could not be tracked and its dividends could be stuck.
- **Root cause:** Every allowed reward asset competed for the same 8 slots, with no reservation for the launch token's own quote.
- **Fix:** [#66](https://github.com/Okpadokx/okpad/pull/66) adds `_trackAssetWithPriority`. A non-primary asset is capped at `MAX_REWARD_ASSETS - 1` until the primary quote is tracked (`_hasPrimaryQuoteTracked`), so the last slot stays available for the primary quote.
- **Regression test:** `test_DividendPool_PatchBlocksMaxRewardAssetsSlotExhaustionGriefing` in [`contracts/test/AdversarialDrainAudit.t.sol`](../contracts/test/AdversarialDrainAudit.t.sol). The first 6 secondary quotes are tracked, the 7th reverts `TooManyRewardAssets`, the victim then launches against USDC, and the staker claims USDC dividends greater than zero. This is a deterministic scenario test, not a fuzz test. Dividend conservation is separately fuzzed by `testFuzz_HolderDividendConservation` (1,000 runs).

---

## 3. Adversarial Drain Audit Results

File: [`contracts/test/AdversarialDrainAudit.t.sol`](../contracts/test/AdversarialDrainAudit.t.sol), added in [#66](https://github.com/Okpadokx/okpad/pull/66). `AdversarialDrainAuditTest`: **16 passed, 0 failed**. `AdversarialProtocolInvariantTest`: **1 passed, 0 failed** (128 runs, 8,192 calls, 0 reverts).

| Category | Test | Outcome |
| --- | --- | --- |
| LP lock escape | `test_LpLockEscape_OwnerCreatorAttackerCannotExtractNft` | Passed. Owner, creator, and attacker cannot move the LP NFT out of `LpLocker`. |
| LP lock escape | `test_LpLockEscape_SpoofedTokenIdAndNonFactoryLockRejected` | Passed. Non-factory `lockPosition`, unknown token IDs, and re-setting the factory are rejected. |
| Malicious fee recipient DoS | `test_MaliciousFeeRecipient_RevertingReceiveCannotDoSCollectRouteOrSwap` | Passed. A reverting recipient does not block collection, routing, or swaps; only that recipient's own claim reverts. |
| Malicious fee recipient DoS | `test_MaliciousFeeRecipient_GasGriefingCannotDoSProtocol` | Passed. A gas-burning recipient does not block `collectFees` or `buyWithOkb`. |
| Dividend slot exhaustion | `test_DividendPool_PatchBlocksMaxRewardAssetsSlotExhaustionGriefing` | Passed. The 7th secondary quote reverts `TooManyRewardAssets`, and the primary USDC dividend remains claimable. |
| Dividend flash-loan / JIT | `test_DividendPool_FlashLoanSameBlockUnstakeAndLateStakerBlocked` | Passed. Same-block unstake reverts, and a late staker earns none of the fees accrued before staking. |
| Dividend inflation | `test_DividendPool_FirstDepositorOneWeiInflationBlocked` | Passed. A 1-wei first stake cannot take a later staker's share. |
| Dividend reentrancy | `test_DividendPool_ReentrancyOnClaimStakeUnstakeBlocked` | Passed. Reentrancy on claim, stake, and unstake is blocked. |
| Dividend pool deployment | `test_DividendPool_ImplementationLockedAndCreate2FrontRunHarmless` | Passed. The implementation stays locked, and a CREATE2 front-run produces the same pool. |
| Dividend accounting | `test_DividendPool_ZeroStakedFeesTrackedNotStranded` | Passed. Fees received while nothing is staked are distributed after a later stake. |
| Tax router drain | `test_TaxRouter_StrandedFundsCannotBeDrained` | Passed. Stray OKB and USDC sent to `TaxRouter` stay untouched by later buys and sells. |
| Tax router reentrancy | `test_TaxRouter_ReentrancyOnSellForQuoteBlocked` | Passed. Reentrancy during the native payout of `sellForQuote` is blocked. |
| Factory griefing | `test_Factory_PoolPreInitAtExtremePriceRevertsWithoutFundLoss` | Passed. A pool pre-initialized at the wrong price makes the launch revert without losing funds; a fresh salt then succeeds. |
| Factory validation | `test_Factory_LaunchFeeAndInputValidationStrict` | Passed. Low launch fee, excess native value on an ERC-20 quote launch, tax above 500 bps, and a disallowed quote all revert. |
| Fee conservation fuzz | `testFuzz_FeeRouterSplitConservation` | Passed, 1,000 runs. |
| Dividend conservation fuzz | `testFuzz_HolderDividendConservation` | Passed, 1,000 runs. |
| Stateful invariants | `invariant_AllLpNftsForeverOwnedByLocker`, `invariant_FeeRouterSolvencyAndExactSplit`, `invariant_DividendPoolSolvencyAndStakeConservation` | Passed. |

Related suites: `EdgeCaseAdversarialTest` (30 passed) covers dust splits, staker fairness, reentrancy, multi-decimal quotes, unauthorized calls, and referral binding. `InvariantProtocolTest` (1 passed) checks solvency, the 70/10/20 split, reverting recipients, dividend solvency, the tax cap, and LP locker immutability.

---

## 4. Frontend & Wallet Approval Audit (`Multicall3` Safety)

Source review of `web/` on `develop` `68de6ed`.

`Multicall3` is `0xcA11bde05977b3631167028862bE2a173976CA11` (`MULTICALL3` in [`web/lib/config.ts`](../web/lib/config.ts)). Every use in the web app is a read through `readContract` of `aggregate3`:

| File | Use |
| --- | --- |
| [`web/lib/rpc.ts`](../web/lib/rpc.ts) | `readContract` → `aggregate3` |
| [`web/lib/prices.ts`](../web/lib/prices.ts) | `readContract` → `aggregate3` |
| [`web/lib/marketData.ts`](../web/lib/marketData.ts) | `readContract` → `aggregate3` |

No `writeContract` or `sendTransaction` in `web/lib`, `web/components`, or `web/app` targets `Multicall3`.

The `multicall` writes in [`web/lib/trade.ts`](../web/lib/trade.ts) are **SwapRouter02** `multicall` (sell, then `unwrapWETH9`), not `Multicall3`.

ERC-20 `approve` calls in the web app:

| Location | Spender | Amount |
| --- | --- | --- |
| `web/lib/trade.ts` `ensureAllowance` | `TaxRouter` for taxed quote buys and sells, or `SwapRouter02` for untaxed quote buys and token sells | The trade's `amountIn` |
| `web/components/LaunchApp.tsx` | `DirectLaunchFactory` (`LAUNCHPAD_ADDRESS`), only for an ERC-20 quote initial buy | The initial `buyAmount` |
| `web/components/HolderDividendsPanel.tsx` | The token's `HolderDividendPool` (`state.pool`) | The stake amount |

No approval is sent with `Multicall3` as the spender. Native OKB buys do not need an ERC-20 approval.

---

## 5. Quote Asset Hygiene

[`contracts/script/DeployMainnet.s.sol`](../contracts/script/DeployMainnet.s.sol) configures **28** ERC-20 quotes. WOKB is enabled in the `DirectLaunchFactory` constructor, for **29** quote pairs in the deploy script. [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json) lists **29** quotes (`totalQuotes: 29`).

The script comment records the exclusion reason as `<$600 pool depth` for:

| Symbol | Address |
| --- | --- |
| `wHOODx` | `0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8` |
| `wCOINx` | `0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e` |
| `wAMZNx` | `0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90` |

A live read of Uniswap V3 pool token balances on X Layer Mainnet `196` at block **79,733,444** found these stablecoin-side balances in the pools checked:

| Quote | Pool | Stablecoin held by the pool |
| --- | --- | --- |
| `wHOODx` | USDG, fee 3000, `0x1aC0b3aA5E57acfa98E1Bf99eF53DD35b7582260` | **2.353709 USDG** |
| `wCOINx` | USDG, fee 3000, `0x04AAd2b26e203aAA0bC4A89305a7B46972476a30` | **1.451656 USDG** |
| `wCOINx` | USDC, fee 500, `0x91db1a80bd51FcBD30c6BFa398EEe0De24eE2663` | **0.490369 USDC** |
| `wAMZNx` | USDG, fee 500, `0x8C1C0d559D1C7AE6ed921cC77abd0f26aC2FE59a` | **601.314479 USDG** |

`wHOODx` and `wCOINx` have only a few dollars of stablecoin in those pools. `wAMZNx` held about 601 USDG on the stablecoin side, so this report does **not** restate `<$600` as a verified USD depth for `wAMZNx`. All three remain excluded from the V1.1 deploy script. Thin quote pools make quote-denominated pricing and buyback conversion easy to move.

The live fork test `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` checks that `wHOODx`, `wCOINx`, and `wAMZNx` are disabled in the V1.1 deployment it exercises.

---

## Appendix: Earlier Verification Snapshot

The sections below are the previous report text. Its Foundry totals (**97 passed**, **16 suites**, `--fuzz-runs 2000`) are an earlier snapshot and are superseded by Section 1 (**269 tests** across **37 suites** including forks, **237** non-fork across **28 suites**, 1,000 fuzz runs, on `main` at v1.7.0).


> **Scope & Transparency Notice:** This is an internal, reproducible engineering verification report generated directly from live Foundry test, fuzz, invariant, coverage, and static-analysis runs against `Okpadokx/okpad`. All commands and outputs below can be independently reproduced from this repository.

- **Date:** December 28, 2026
- **Toolchain:** Foundry `forge 1.10.1` · Solc `0.8.33` (`optimizer = true`, `optimizer_runs = 200`, `via_ir = true`)
- **Target Network:** X Layer Mainnet (Chain ID `196`) · RPC `https://rpc.xlayer.tech`
- **Historical V1 Verification:** All 6 deployed V1 core contracts are **Sourcify `exact_match`** verified (both creation and runtime bytecode)
- **Prior Internal Security Review:** See [`docs/SECURITY_REVIEW.md`](./security/internal-reviews.md) for the three V2 hook findings (`V2-01`, `V2-02`, `V2-03`) fixed in `v1.3.0`.

---

## 1. Historical V1 X Layer Mainnet (`196`) Contracts (Superseded by V1.1 in PR #68)

> **Superseded:** The addresses below were the initial V1 deployment (`allowedQuoteCount() == 32`). X Layer Mainnet `196` now runs **V1.5** (`DirectLaunchFactory` `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529`, `allowedQuoteCount() == 29`); see [`deployments/xlayer-196.json`](../deployments/xlayer-196.json) and [`docs/AUDIT_READINESS_REPORT.md`](./security/internal-reviews.md).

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

> These sizes belong to the earlier report snapshot. Live V1.5 bytecode sizes are listed in [`docs/CONTRACTS.md`](./contracts.md).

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

Following the Dec 28, 2026 pre-launch Mainnet `196` security audit, three P1 contract findings and three ultra-thin xStock quote pairs were resolved in `contracts/src/` and `contracts/script/DeployMainnet.s.sol`. Full upgrade and redeploy instructions live in [`docs/V1_1_UPGRADE_NOTES.md`](./archive/v1-1-upgrade-notes.md).

| ID | Contract | Finding & Root Cause | V1.1 Fix | Automated Proof |
| --- | --- | --- | --- | --- |
| **V1.1-01** | `FeeRouter.sol` | `executeBuybackAndBurnQuote` calls `IWOKB(wokb).withdraw(wokbOut)` into `FeeRouter`, which lacked a `receive()` handler and reverted on every ERC-20 quote buyback. | Added WOKB-restricted `receive() external payable { if (msg.sender != wokb) revert OnlyWokb(); }`. | `test_FeeRouter_ReceiveAcceptsWokbUnwrap`, `test_FeeRouter_ReceiveRejectsDirectOKBFromStranger`, `test_FeeRouter_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken`, `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` |
| **V1.1-02** | `LpLocker.sol` | `_swapTokenFees` swapped collected token-side LP fees with `amountOutMinimum: 0`, making permissionless `collectFees` sandwichable. | Added overloaded `collectFees(uint256 tokenId, uint256 minQuoteOut)` and `collectFeesForToken(address token, uint256 minQuoteOut)` (preserving 1-arg ABI compatibility) plus an on-chain 5-minute Uniswap V3 `observe([300, 0])` TWAP floor (`MAX_SLIPPAGE_BPS = 500`, 5%). Explicit `minQuoteOut > 0` strictly reverts with `Slippage()`; 1-arg permissionless calls preserve tokens in `pendingTokenFees` if a sandwich breaches the TWAP floor. | `test_LpLocker_CollectFees_ExplicitMinQuoteOutEnforced`, `test_LpLocker_CollectFees_TwapFloorBlocksSandwich`, `test_LpLocker_CollectFees_TwapFloorPassesWhenFairPrice`, `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` |
| **V1.1-03** | `FeeRouter.sol` | Permissionless `executeBuybackAndBurn(uint256 minTokensOut)` and `executeBuybackAndBurnQuote(address quote, uint256 minTokensOut)` accepted `minTokensOut == 0`. | Enforced `if (minTokensOut == 0) revert ZeroMinOut();` on both buyback entry points. | `test_FeeRouter_ExecuteBuybackAndBurn_RevertsOnZeroMinOut`, `test_FeeRouter_ExecuteBuybackAndBurnQuote_RevertsOnZeroMinOut`, `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` |
| **V1.1-04** | `DeployMainnet.s.sol` | Three xStock quote pairs (`wHOODx`, `wCOINx`, `wAMZNx`) had very thin stablecoin-side liquidity on X Layer Mainnet `196` (`wHOODx` and `wCOINx` held only a few dollars; `wAMZNx` held about 601 USDG). | Removed `wHOODx`, `wCOINx`, and `wAMZNx` from `DeployMainnet._configureQuotes`, leaving **29 liquid quote pairs** (WOKB + 28 deep ERC-20s). | `DeployMainnet.s.sol` dry-run (`allowedQuoteCount == 29`), `test_Fork_V1_1_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken` |

### V1.1 Slither `0.11.6` & Bytecode Size Results
- **Slither `0.11.6`:** `0` new High/Critical findings (`2` previously reviewed false positives remain unchanged in `contracts/slither-reviewed.json`: `TaxRouter.sol:106 sellForQuote` and `FeeRouter.sol:263 _buyMainAndBurn`).
- **Updated V1.1 Runtime Bytecode Sizes (EIP-170 limit `24,576 B`):**
  - `FeeRouter`: `9,028 B` runtime (`15,548 B` margin)
  - `LpLocker`: `10,234 B` runtime (`14,342 B` margin)
- **Live Mainnet `196` Dry-Run (`forge script script/DeployMainnet.s.sol --rpc-url https://rpc.xlayer.tech`, no `--broadcast`):**
  - Estimated gas: `19,780,770` · Estimated max fee: `0.040000001 gwei` · Estimated OKB required: **`0.00079123 OKB`**


---

## Historical V1.4 X Layer Mainnet (196) Verification & Web QA

See [`docs/V1_4_MAINNET_VERIFICATION.md`](./archive/v1-4-mainnet-verification.md) for the superseded V1.4 deployment and E2E verification launch (`V14STD`, LP `#99915`) and the exact 70/10/20 fee-split proof. The earlier V1.1 report, [`docs/V1_1_MAINNET_VERIFICATION.md`](./archive/v1-1-mainnet-verification.md), records the live-address fork verification (`contracts/test/V1_1LiveForkVerification.t.sol`), the 1,500-run fuzz/invariant stress results, and the `okpad.family` defensive web/API audit.
