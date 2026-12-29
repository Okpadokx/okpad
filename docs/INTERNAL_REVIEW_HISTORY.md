# OKPad Internal Security Review History

This page records the successive internal engineering security reviews conducted on OKPad prior to public launch, summarizing what each round found, how each finding was fixed, and which automated regression tests verify the fix.

> **Scope note:** Every round below is an **internal engineering security review** performed by the OKPad team using Foundry unit/fuzz/invariant suites, live X Layer Mainnet fork simulations, Slither static analysis, and manual code review. Full risk-to-test traceability is maintained in [`docs/RISK_TO_TEST_MAP.md`](./RISK_TO_TEST_MAP.md) and reproduced with `make security-evidence`.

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
- **Known operational item (non-exploit):** Single-EOA ownership (`0xf9CA...bA1A`) remains active during initial launch and is tracked for migration to a Safe multisig in [`docs/MULTISIG_GOVERNANCE.md`](./MULTISIG_GOVERNANCE.md).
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

- **Scope:** Pre-launch internal review of the live V1.4 contracts on an X Layer Mainnet (`196`) fork (pinned block `79,795,328`), plus live `eth_call` checks against X Layer Mainnet. Covers `DirectLaunchFactory` launch execution for every allowlisted quote, `LaunchpadTokenDeployer` / `LaunchpadToken` wiring, and `HolderDividendPool` reward accounting.
- **Key findings & fixes:**
  1. **Launch blocker — non-OKB launches reverted on X Layer (`DirectLaunchFactory`):** The V1.4 contracts were compiled for the Osaka EVM target, and the deployed bytecode contained the Osaka `CLZ` opcode (`0x1e`), which X Layer Mainnet (`196`) does not support. Launches quoted in anything other than OKB (for example USDC, USDG, or tokenized stocks) reverted on the live chain with `EVM error: NotActivated`. Local and fork tests ran on an EVM that supports `CLZ`, which is why they passed. OKB-quoted launches, buys, sells, claims, and the 70/10/20 fee split worked from an ordinary wallet. No funds were at risk.
     - **Fix (commit `5f7a2bd`):** `contracts/foundry.toml` pins `evm_version = "cancun"` and `hardfork = "cancun"`, and `contracts/lib/openzeppelin-contracts` is pinned to OpenZeppelin Contracts `v5.7.0` (`cab19933`), whose `Math` library does not emit `CLZ`. A new CI guard, `scripts/check-evm-opcodes.mjs`, runs after `forge build` and fails if the Cancun target is missing, if any V1 contract artifact was not compiled for Cancun, if runtime or initcode exceeds the EIP-170 / EIP-3860 size limits, or if any executable instruction uses an opcode outside the Cancun set (including `CLZ`).
     - **Pre-deploy check:** A live `eth_call` of `launchQuoted(..., USDC, ...)` on the V1.4 `DirectLaunchFactory` reverted with `NotActivated`; the same call with a state override that replaced the factory code with the Cancun build from `5f7a2bd` succeeded.
  2. **Medium — NEW-M1: 1-block dividend sniping of uncollected LP fees (`HolderDividendPool`):** On V1.4, `stake()` synced only rewards already sitting in `FeeRouter`, not LP fees still uncollected inside the Uniswap V3 position. A holder could stake in block N, trigger `LpLocker` fee collection and `syncRewards()` in the same block, then unstake and claim in block N+1. In the live-fork proof, a sniper holding 9× the honest staker's tokens captured `87.29%` of a `0.42 OKB` dividend share after one block of staking. An existing large holder pays only gas, so the attack is profitable for almost any non-dust fee batch.
  3. **Low — NEW-L1: zero-staker `undistributed` capture (`HolderDividendPool`):** On V1.4, rewards that arrived while `totalStaked == 0` were released in full at the next sync, so a first staker with `1 wei` could take 100% of that backlog and exit one block later (`0.14 OKB`, 100%, in the live-fork proof).
     - **Fix for NEW-M1 and NEW-L1 (in progress, TODO-VERIFY against the final V1.5 code):** An initial V1.5 staking-with-streaming draft was reviewed internally, which caught small-decimal rounding loss and timing edge cases, and was superseded by a full redesign to **automatic, no-staking, on-chain time-weighted rounds**:
       - `LaunchpadTokenDeployer` is extracted from `DirectLaunchFactory` to provide EIP-170 bytecode headroom (**TODO-VERIFY** exact final byte sizes), and `LaunchpadToken` adds a one-shot `setDividendPool` + `_update` transfer hook that notifies `HolderDividendPool.onTokenTransfer` (zero overhead when dividends are disabled).
       - `HolderDividendPool` computes backward-looking rounds 100% on-chain: each eligible holder's weight is `balance × seconds held since the previous round`, fees are credited in full when `syncRewards()` closes the round, a full exit (`balance == 0`) before round close forfeits that round's weight to remaining holders (partial sells keep weight), zero total weight carries fees over, and a short on-chain minimum round length guards against rapid-close gaming (**TODO-VERIFY** exact constant).
       - Exclusions are limited to the token's own Uniswap V3 pool, OKPad protocol contracts, and burn addresses (`0x0`, `0xdead`, `0x1`); other contracts count as holders (**TODO-VERIFY** final exclusion list and removal/no-op of `setExcludedContract` / `excludeV3Pool`).
       - A permissionless keeper closes rounds once roughly $1.50 in fees has accrued and pushes payouts directly to wallets (carrying over per-holder shares under ~$0.15; both configurable keeper settings), while any holder can call `claim()` directly on-chain as a fallback. Undeliverable payouts remain claimable for 90 days before returning to the pot (**TODO-VERIFY** exact on-chain constants, `TaxRouter` creator-tax routing, and final NEW-M1 / NEW-L1 regression results).
  4. **Documentation overclaim:** `docs/HOLDER_DIVIDENDS.md` stated that incoming stakers "can never capture pre-existing un-synced fees". That only covered fees already routed into `FeeRouter`, not uncollected LP fees, and it contradicted the residual risk recorded in `docs/THREAT_MODEL.md` section 5.4. The wording is corrected in this round, and V1.4 vs V1.5 behavior is documented separately.
- **Open low findings carried forward (not changed in V1.5):**
  - **NEW-L2:** `LaunchMath._pow10001Half` approximates `sqrt(1.0001)`, so quotes with `startingMc > ~5.5e28` would make `positionManager.mint` revert. None of the 29 live quotes is affected.
  - **NEW-L3:** `setQuote(wokb, ...)` changes the `startingMc` recorded in `TokenInfo` and events, while OKB launches use the hardcoded 32 / 100 / 200 OKB ranges. There is no live mismatch while the WOKB presets stay at 32 / 100 / 200 OKB, so those presets must not be changed on the current contracts.
- **Regression suites:** `scripts/check-evm-opcodes.mjs` (CI), `contracts/test/V1_5AllQuotesOnePercentFeeFork.t.sol`, and **TODO-VERIFY** the final V1.5 automatic holder dividend unit, fuzz, invariant, and fork regression suites (including NEW-M1 and NEW-L1 reproductions).
