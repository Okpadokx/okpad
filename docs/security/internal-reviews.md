# OKPad Internal Security Review History

> **Audit status:** There has been **no independent third-party audit yet**. This document records internal security review and testing by the OKPad team.

This page records the successive internal engineering security reviews conducted on OKPad prior to public launch, summarizing what each round found, how each finding was fixed, and which automated regression tests verify the fix.

> **Scope note:** Every round below is an **internal engineering security review** performed by the OKPad team using Foundry unit/fuzz/invariant suites, live X Layer Mainnet fork simulations, Slither static analysis, and manual code review. Full risk-to-test traceability is maintained in [`docs/RISK_TO_TEST_MAP.md`](../security/risk-to-test-map.md) and reproduced with `make security-evidence`.

---

## Round 1: V1.1 → V1.2 (Quote Math, Oracle Precision & Liquidity Hygiene)

- **Scope:** `DirectLaunchFactory`, `LaunchMath`, `FeeRouter`, `LpLocker`, `TaxRouter`, `HolderDividendPool`, and the 29-quote X Layer allowlist.
- **Key findings & fixes:**
  1. **Low-decimal quote overflow in `LaunchMath.sqrtPriceX96FromAmounts`:** Launches quoted in 8-decimal assets (notably `xBTC`) could overflow intermediate `FullMath` / `sqrtPriceX96` calculations for one token ordering. Fixed by using overflow-safe 512-bit scaling in `LaunchMath` and verified across all 29 allowlisted quotes in both token orderings (`token < quote` and `token > quote`).
  2. **Ultra-thin xStock quote pools excluded:** Removed three illiquid xStock quote pairs (`wHOODx`, `wCOINx`, `wAMZNx`) with very thin stablecoin-side liquidity (`wHOODx` and `wCOINx` held only a few dollars; `wAMZNx` held about 601 USDG) so the allowlist keeps only quotes with real on-chain liquidity.
  3. **Same-block dividend flash-stake guard & fee accounting:** Hardened `HolderDividendPool` accounting (`SameBlockUnstake`) and non-double-counting of retried `pendingTokenFees` in `LpLocker`.
- **Regression suites:** `contracts/test/V1_2SecurityHardeningPass.t.sol`, `contracts/test/AuditEconomicHardening.t.sol`, `contracts/test/OKPadV1_1SecurityFixes.t.sol`.

---

## Round 2: V1.2 → V1.3 (Buyback Access, Route Validation, Nonce Isolation & TWAP Protection)

- **Scope:** Full adversarial review of live V1.2 contracts (`0x9f86...571B`) on X Layer Mainnet fork.
- **Key findings & fixes:**
  1. **Permissionless buyback sandwich & rigged multi-hop route hijacking (`FeeRouter`):** V1.2 allowed anyone to trigger `executeBuybackAndBurn` and relied on automatic pool discovery for ERC-20 quote buybacks. Fixed by restricting both `executeBuybackAndBurn` and `executeBuybackAndBurnQuote` to an owner-designated `buybackExecutor`, removing automatic pool discovery, requiring canonical 1–3 hop V3 path validation, and enforcing nonzero slippage minimums on every leg.
  2. **Global `launchNonce` CREATE2 front-running & non-atomic dividend attachment (`DirectLaunchFactory`):** A concurrent launch could shift another creator's predicted CREATE2 address or race `HolderDividendPool` attachment. Fixed by switching to per-creator `creatorNonce[creator]` and adding one-shot `setDividendFactory` with atomic `HolderDividendPool` deployment when `feeRecipient == dividendFactory`.
  3. **TWAP ring-buffer overwrite & zero-minimum fallback swap (`LpLocker`):** Pools with observation cardinality 1 could have their TWAP overwritten or fall back to an unprotected swap; conversely, very large parked `pendingTokenFees` balances could exceed the 5% TWAP impact threshold and become stuck. Fixed by bumping observation cardinality to 32 on launch, computing an adaptive `[60s, 300s]` TWAP window from `slot0()` + `observations()`, removing the zero-minimum fallback swap, adding authorized chunked `swapPendingTokenFees`, and hardening `onERC721Received` to reject arbitrary NFTs.
- **Regression suites:** `contracts/test/V1_3SecurityFixes.t.sol`, `contracts/test/V1_3MainnetForkRehearsal.t.sol`.

---

## Round 3: V1.3 → V1.4 (Closing TWAP Bypass on `swapPendingTokenFees` and `<60s` Collect)

- **Scope:** Post-deploy internal adversarial review of V1.3 (`0x7cB1...886c`) before public release `v1.7.0`.
- **Key finding & fix:**
  1. **Medium — Creator TWAP bypass on token-side LP fees (`LpLocker`):** `swapPendingTokenFees(token, amountIn, minQuoteOut)` checked only `minQuoteOut > 0` without enforcing `_twapMinQuoteOut`, and `_isAuthorizedCollector` allowed a token's creator (including on `HolderDividendPool` tokens where the creator's share is 0%) to call `swapPendingTokenFees(token, amt, 1)` or `collectFees(id, 1)` when TWAP was unavailable. A dishonest creator could depress spot price, sell parked token-side fees cheap, and buy back.
  2. **Fix in V1.4 (`LpLocker.sol`, zero ABI changes):**
     - Whenever pool TWAP is available (`>= 60s` oracle history), **every** fee swap path (`_collectFees` and `swapPendingTokenFees`) strictly enforces `effectiveMinOut = max(minQuoteOut, twapMin)`.
     - Whenever TWAP is unavailable (`< 60s` or uninitialized), **only `owner()`** may swap token-side fees without a TWAP floor; creators, fee recipients, and strangers revert with `TwapUnavailable()`.
     - Authorized collectors can still unwind large parked balances in chunks via `swapPendingTokenFees`, with every chunk respecting the 5% TWAP floor.
- **Known operational item (non-exploit):** Single-EOA ownership (`0xf9CA...bA1A`) remains active during initial launch and is tracked for migration to a Safe multisig in [`docs/MULTISIG_GOVERNANCE.md`](../admin-powers.md).
- **Regression suites:** `contracts/test/V1_4TwapEnforcement.t.sol`, `contracts/test/V1_4InternalReviewRegressions.t.sol`, `contracts/test/V1_3MainnetForkRehearsal.t.sol`.

---

## Round 4: Off-Chain App, API & Developer Tools Internal Review (`v1.7.0`)

- **Scope:** Next.js web app (`web/`), API routes, `@okpad/sdk`, CLI, MCP server, indexer, manifests, and CI workflows.
- **Key findings & fixes:**
  1. **Buyback UI executor gating & QuoterV2 slippage floor (`web/`):** The V1.3 UI still showed an enabled buyback button for non-executors and passed `minTokensOut = 1n`. Fixed by reading `buybackExecutor()` from chain, gating the buyback action to the designated executor only, and computing a QuoterV2-backed slippage floor before submitting.
  2. **Custom error decoding (`web/lib/preflight.ts`):** Added human-readable revert decoders for all V1.3/V1.4 custom errors (`OnlyBuybackExecutor`, `InvalidAmount`, `InvalidRoute`, `ZeroMinOut`, `TwapUnavailable`, `OnlyAuthorizedCollector`, `DividendFactoryAlreadyLocked`, `UnexpectedNft`) aligned with the V1.4 TWAP rules.
  3. **Comment API IP rate limiting (`web/app/api/comments/route.ts`):** Added sliding-window IP rate limiting prior to ECDSA signature verification to prevent unauthenticated signature-verification CPU flooding.
  4. **Verification token hiding & manifest parity (`web/lib/config.ts`, `scripts/check-manifests.mjs`):** Hid all five internal pre-launch verification tokens (`V12TEST`, `V12DIV`, `V13STD`, `V13DIV`, `V14STD`) from Explore and verified 100% address/ABI/deploy-block parity across `deployments/`, `abis/`, `sdk/`, `web/`, `cli/`, `mcp/`, and `indexer/`.
- **Regression suites:** `web/lib/__tests__/buybackGuard.test.ts`, `web/lib/__tests__/preflight.test.ts`, `web/lib/__tests__/hiddenExploreTokens.test.ts`, `web/test/comments.test.mjs`.

---

## Round 5: V1.4 → V1.5 (X Layer Opcode Compatibility & Automatic Time-Weighted Holder Dividends)

- **Scope:** Pre-launch internal review of the V1.4 contracts (now superseded) on an X Layer Mainnet (`196`) fork (pinned block `79,795,328`), plus live `eth_call` checks against X Layer Mainnet. Covers `DirectLaunchFactory` launch execution for every allowlisted quote, `LaunchpadTokenDeployer` / `LaunchpadToken` wiring, and `HolderDividendPool` reward accounting.
- **Key findings & fixes:**
  1. **Launch blocker — non-OKB launches reverted on X Layer (`DirectLaunchFactory`):** The V1.4 contracts were compiled for the Osaka EVM target, and the deployed bytecode contained the Osaka `CLZ` opcode (`0x1e`), which X Layer Mainnet (`196`) does not support. Launches quoted in anything other than OKB (for example USDC, USDG, or tokenized stocks) reverted on the live chain with `EVM error: NotActivated`. Local and fork tests ran on an EVM that supports `CLZ`, which is why they passed. OKB-quoted launches, buys, sells, claims, and the 70/10/20 fee split worked from an ordinary wallet. No funds were at risk.
     - **Fix (commit `5f7a2bd`):** `contracts/foundry.toml` pins `evm_version = "cancun"` and `hardfork = "cancun"`, and `contracts/lib/openzeppelin-contracts` is pinned to OpenZeppelin Contracts `v5.7.0` (`cab19933`), whose `Math` library does not emit `CLZ`. A new CI guard, `scripts/check-evm-opcodes.mjs`, runs after `forge build` and fails if the Cancun target is missing, if any V1 contract artifact was not compiled for Cancun, if runtime or initcode exceeds the EIP-170 / EIP-3860 size limits, or if any executable instruction uses an opcode outside the Cancun set (including `CLZ`).
     - **Pre-deploy check:** A live `eth_call` of `launchQuoted(..., USDC, ...)` on the V1.4 `DirectLaunchFactory` reverted with `NotActivated`; the same call with a state override that replaced the factory code with the Cancun build from `5f7a2bd` succeeded.
  2. **Medium — NEW-M1: 1-block dividend sniping of uncollected LP fees (`HolderDividendPool`):** On V1.4, `stake()` synced only rewards already sitting in `FeeRouter`, not LP fees still uncollected inside the Uniswap V3 position. A holder could stake in block N, trigger `LpLocker` fee collection and `syncRewards()` in the same block, then unstake and claim in block N+1. In the live-fork proof, a sniper holding 9× the honest staker's tokens captured `87.29%` of a `0.42 OKB` dividend share after one block of staking. An existing large holder pays only gas, so the attack is profitable for almost any non-dust fee batch.
  3. **Low — NEW-L1: zero-staker `undistributed` capture (`HolderDividendPool`):** On V1.4, rewards that arrived while `totalStaked == 0` were released in full at the next sync, so a first staker with `1 wei` could take 100% of that backlog and exit one block later (`0.14 OKB`, 100%, in the live-fork proof).
     - **Fix for NEW-M1 and NEW-L1 (implemented in the integrated V1.5 contracts, `7ed68bd`):** An initial V1.5 staking-with-streaming draft was reviewed internally, which caught small-decimal rounding loss and timing edge cases, and was superseded by a full redesign to **automatic, no-staking, on-chain time-weighted rounds**:
       - `LaunchpadTokenDeployer` is extracted from `DirectLaunchFactory` to provide EIP-170 bytecode headroom (`DirectLaunchFactory` runtime 15,922 bytes, 8,654 bytes under the 24,576-byte limit; `LaunchpadTokenDeployer` 5,088 bytes), and `LaunchpadToken` adds a one-shot `setDividendPool` + `_update` transfer hook that notifies `HolderDividendPool.onTokenTransfer` (zero overhead when dividends are disabled).
       - `HolderDividendPool` computes backward-looking rounds 100% on-chain: each eligible holder's weight is `balance × seconds held since the previous round`, fees are credited in full when `syncRewards()` closes the round, a full exit (`balance == 0`) before round close forfeits that round's weight to remaining holders (partial sells keep weight), zero total weight carries fees over, and a round can close only after `MIN_ROUND_DURATION` = 300 seconds and only once waiting rewards reach the pool's `minRoundReward` floor (preset-0 starting market cap / 4,000, minimum 1), which guards against rapid-close gaming.
       - Exclusions are limited to the token's own Uniswap V3 pool, OKPad protocol contracts, and burn addresses (`0x0`, `0xdead`, `0x1`); the dividend pool itself, `HolderDividendFactory`, `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `SwapRouter02`, the V3 position manager, and `TaxRouter`; other contracts count as holders. `setExcludedContract` and `excludeV3Pool` remain in the ABI and revert `ExclusionManagementDisabled()`.
       - A permissionless keeper closes rounds once roughly $1.50 in fees has accrued and pushes payouts directly to wallets (carrying over per-holder shares under ~$0.15; both configurable keeper settings), while any holder can call `claim()` directly on-chain as a fallback. Failed automatic payouts are isolated per holder and remain claimable for `EXPIRY_DURATION` = 90 days before anyone can return them to the pot with `reclaimExpired` / `batchReclaimExpired`. `TaxRouter` forwards extra tax to `FeeRouter` for the launch's `feeRecipient`, so with Holder Dividends enabled the creator share of the tax reaches the dividend pool.
  4. **Documentation overclaim:** `docs/HOLDER_DIVIDENDS.md` stated that incoming stakers "can never capture pre-existing un-synced fees". That only covered fees already routed into `FeeRouter`, not uncollected LP fees, and it contradicted the residual risk recorded in `docs/THREAT_MODEL.md` section 5.4. The wording is corrected in this round, and V1.4 vs V1.5 behavior is documented separately.
- **Open low findings carried forward (not changed in V1.5):**
  - **NEW-L2:** `LaunchMath._pow10001Half` approximates `sqrt(1.0001)`, so quotes with `startingMc > ~5.5e28` would make `positionManager.mint` revert. None of the 29 live quotes is affected.
  - **NEW-L3:** `setQuote(wokb, ...)` changes the `startingMc` recorded in `TokenInfo` and events, while OKB launches use the hardcoded 32 / 100 / 200 OKB ranges. There is no live mismatch while the WOKB presets stay at 32 / 100 / 200 OKB, so those presets must not be changed on the current contracts.
- **Regression suites:** `scripts/check-evm-opcodes.mjs` (CI), `contracts/test/V1_5AllQuotesOnePercentFeeFork.t.sol`, `contracts/test/OKPadHolderDividends.t.sol` (including `test_AntiSniping_MinRoundLength_And_LateBuyer` for NEW-M1 and `test_ZeroHolder_CarriesFees_And_ResetsClockOnFirstBuyer` for NEW-L1), `contracts/test/OKPadHolderDividendsInvariant.t.sol`, `contracts/test/OKPadHolderDividendsFork.t.sol`, `contracts/test/V1_5AutoDividendsE2EFork.t.sol`, `contracts/test/DividendFeeRouting.t.sol`, `contracts/test/PlatformFeeCapture.t.sol`, and `contracts/test/LaunchpadTokenDeployer.t.sol`. On a clean export of `7ed68bd`, the non-fork suite passed 278/278 and the fork suite passed 36/36 under `--hardfork cancun`.

---

## Round 6: V1.5 Automatic Dividends, Factory Extraction & Keeper (Internal Reviews)

- **Scope:** Separate internal reviews of the automatic `HolderDividendPool` / `HolderDividendFactory`, the `DirectLaunchFactory` refactor that extracts `LaunchpadTokenDeployer`, and the off-chain dividend keeper, checked against the integrated V1.5 contracts at `7ed68bd`.
- **Dividend pool gas and collection review:**
  - **Critical — fixed:** `syncRewards()` forwarded a fixed 500,000-gas stipend to `LpLocker.collectFeesForToken`, which needs about 657,000–696,000+ gas on an X Layer fork. Collection always failed, and because dividend-token LP collection is restricted to the pool, LP fees for holders, treasury, and buyback would have been stranded. The fixed stipend was removed, all available gas is forwarded, and `syncRewards()` requires `MIN_COLLECT_GAS` = 1,500,000 gas on entry. Re-verified on a live X Layer 196 fork with the real `LpLocker` for OKB and USDC pools.
  - **High — fixed:** `syncRewards()` ignored every non-empty `LpLocker` revert, so a round could close without collecting LP fees. It now ignores only the exact `NothingToCollect()` selector (`0x7b2c2fef`) and reverts `CollectionFailed()` otherwise.
  - **Medium — fixed:** the carried `rewardRemainder` released only one `weight` per round, so dust could stay trapped after a sharp drop in round weight. It now uses division and modulo.
  - **Medium — fixed:** a smart wallet whose `receive()` used more than the 50,000-gas push limit could have its 90-day expiry clock started by any caller. `PUSH_GAS_LIMIT` was raised to 100,000, and failed payouts are isolated from later rewards. Smart-wallet holders can still pull with `claim()` within 90 days.
  - **Low — fixed:** `deployPoolForLaunch` could deploy a pool before `TaxRouter` was wired, leaving `TaxRouter` unexcluded. It now reverts `TaxRouterNotSet()`.
  - **Low — fixed:** a dividend fork test used the wrong position manager address and mocked `LpLocker`. It was corrected, and real-`LpLocker` fork coverage was added.
  - **Low — accepted:** defensive clamping in `onTokenTransfer` is kept so token transfers never revert; the factory wires the hook before any non-excluded address can receive tokens.
- **Dividend accounting review:**
  - **Medium — fixed:** permissionless `batchClaimFor` settled users with zero payout, which truncated and permanently lost sub-1-wei accrual across rounds on low-decimal reward assets. It now skips users whose `pendingRewards` is zero before settling them.
  - **Medium — fixed:** a 1-wei direct donation plus `syncRewards()` could close a round and erase incumbents' accumulated time weight. Rounds now close only when waiting rewards reach `minRoundReward`.
  - **Low — fixed:** same remainder-carry issue as above.
  - **Low — mitigated by the factory:** pre-hook balances could be clamped and falsely forfeit weight. `DirectLaunchFactory` sets the dividend pool before any initial buy.
  - **Low — accepted:** 1-wei token dust transfers can truncate sub-1-wei accrual for the touched holder.
  - **Informational:** keeping 1 wei avoids full-exit forfeiture, which matches the no-minimum-balance rule.
  - The review found the core time-weighted accounting, solvency, and forfeiture conservation sound across differential fuzzing against an independent reference model.
- **Factory extraction review:**
  - **High (integration) — fixed:** `DeployMainnet.s.sol` still deployed the legacy staking `HolderDividendFactory`. It now deploys the automatic `HolderDividendFactory` with its full constructor arguments, calls `setTaxRouter`, and asserts the dividend factory wiring, including `dividendFactory.taxRouter()`.
  - **Medium — fixed:** a test predicted a CREATE2 token address using `DirectLaunchFactory` as the deployer instead of `LaunchpadTokenDeployer`.
  - **Low — verified:** `LaunchpadToken._update` calls the pool hook directly, so the hook must never revert. `onTokenTransfer` is written to that requirement.
  - The review confirmed launch behavior parity, that no existing test assertions were weakened, and that `LaunchpadTokenDeployer.setFactory` is owner-only and one-shot.
- **Keeper review:** the keeper review findings on log scanning, collection gas, round-close thresholds, durable state, and unattended operation were fixed in the keeper: 100-block multi-address log scans, at least 2,000,000 gas for `syncRewards()`, a round-close threshold of `max(keeper threshold, minRoundReward)`, state stored on a dedicated `keeper-state` branch, and a GitHub Actions workflow scheduled every 15 minutes.
- **Regression suites:** `contracts/test/OKPadHolderDividends.t.sol`, `contracts/test/OKPadHolderDividendsInvariant.t.sol`, `contracts/test/OKPadHolderDividendsFork.t.sol`, `contracts/test/V1_5AutoDividendsE2EFork.t.sol`, `contracts/test/LaunchpadTokenDeployer.t.sol`, `contracts/test/PlatformFeeCapture.t.sol`, `contracts/test/DividendFeeRouting.t.sol`.
