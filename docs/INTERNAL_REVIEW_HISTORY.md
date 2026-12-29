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
