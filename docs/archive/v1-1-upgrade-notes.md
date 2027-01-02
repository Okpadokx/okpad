> **Superseded:** This document records the superseded V1.1 deployment. The live site uses V1.6. V1.5 remains only for tokens already launched on it. Current addresses are in [Contracts](../contracts.md). The V1.5 record is [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md).

# OKPad V1.1 Upgrade Notes — Security Fixes & Redeploy Checklist

> **Historical:** V1.1 (block `79,733,501`) has been superseded by later deployments, including V1.4 (block `79,791,453`) and V1.5 (block `79,809,137`). The live site uses V1.6. V1.5 remains only for tokens already launched on it. Current addresses are in [`deployments/xlayer-196.json`](../../deployments/xlayer-196.json) and [Contracts](../contracts.md). The V1.5 record is [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md).

- **Date:** December 28, 2026
- **Branch:** `fix/v1-1-feerouter-and-slippage`
- **Target Network:** X Layer Mainnet (Chain ID `196`)
- **Historical Deployment Status:** **Deployed and verified on X Layer Mainnet `196` (block `79,733,501`, PR #68).** All 6 V1.1 contracts are **Sourcify exact-match** verified, and `deployments/xlayer-196.json` / `deployments/xlayer-196-quotes.json` point to the live V1.1 suite (`29` quotes). See [`docs/AUDIT_READINESS_REPORT.md`](../security/internal-reviews.md) for the formal 10-section audit readiness report.

---

## 1. Root Causes & Exact Contract Fixes

### 1.1 `FeeRouter.sol` — ERC-20 Quote Buyback WOKB Unwrap (`receive()`)
- **Root Cause:** `FeeRouter.executeBuybackAndBurnQuote(address quote, uint256 minTokensOut)` swaps an ERC-20 quote fee balance into `WOKB` and calls `IWOKB(wokb).withdraw(wokbOut)` before calling `_buyMainAndBurn(wokbOut, minTokensOut)`. Because V1 `FeeRouter` had no `receive() external payable` function, the native OKB transfer from `WOKB.withdraw` always reverted, trapping the 20% buyback share of any ERC-20-quoted launch. (All 6 V1 mainnet launches used WOKB, so zero funds were trapped on V1.)
- **Fix (`contracts/src/FeeRouter.sol`):**
  - Added `error OnlyWokb();`.
  - Added a WOKB-restricted `receive()` handler:
    ```solidity
    receive() external payable {
        if (msg.sender != wokb) revert OnlyWokb();
    }
    ```
  - Stray direct OKB transfers from any non-WOKB address still revert with `OnlyWokb()`, while `IWOKB(wokb).withdraw(...)` succeeds cleanly.

### 1.2 `LpLocker.sol` — Slippage Protection on `collectFees`
- **Root Cause:** `LpLocker._swapTokenFees` called Uniswap V3 `SwapRouter02.exactInputSingle` with `amountOutMinimum: 0`, allowing MEV searchers to sandwich permissionless `collectFees` transactions when swapping accrued token-side LP fees into the quote asset. (Locked LP NFT principal itself could never be withdrawn.)
- **Fix (`contracts/src/LpLocker.sol`, `contracts/src/interfaces/ILpLocker.sol`, `contracts/src/interfaces/IFeeRouter.sol`, `contracts/src/interfaces/uniswap/IUniswapV3.sol`):**
  - Added constants `TWAP_WINDOW = 300` (5-minute TWAP), `MAX_SLIPPAGE_BPS = 500` (5% max tolerance), `BPS_DENOMINATOR = 10_000`, and `error Slippage();`.
  - Preserved backward-compatible 1-arg `collectFees(uint256 tokenId)` and `collectFeesForToken(address token)` (100% ABI compatible with existing SDK/web callers) and added explicit-slippage overloads:
    - `collectFees(uint256 tokenId, uint256 minQuoteOut)`
    - `collectFeesForToken(address token, uint256 minQuoteOut)`
  - Added `_twapMinQuoteOut(token, quote, tokenFees)`, querying `IUniswapV3Pool(pool).observe([300, 0])` via `feeRouter.v3Factory()` and computing the 5% slippage floor using `LaunchMath.getSqrtRatioAtTick` and OpenZeppelin `Math.mulDiv` (with clean `0` fallback when a newly created pool has `< 300s` of oracle history).
  - Enforces `effectiveMinOut = max(minQuoteOut, twapMin)`:
    - Explicit `minQuoteOut > 0` calls strictly revert with `Slippage()` if output `< effectiveMinOut`.
    - Permissionless 1-arg calls catch TWAP-protected swap reverts cleanly and preserve `tokenFees` in `pendingTokenFees[token]` so zero fees are lost to sandwich attacks.

### 1.3 `FeeRouter.sol` — Non-Zero Buyback Slippage Guard
- **Root Cause:** Permissionless `executeBuybackAndBurn(uint256 minTokensOut)` and `executeBuybackAndBurnQuote(address quote, uint256 minTokensOut)` accepted `minTokensOut == 0`, allowing an attacker to sandwich a buyback down to zero output.
- **Fix (`contracts/src/FeeRouter.sol`):**
  - Added `error ZeroMinOut();`.
  - Added `if (minTokensOut == 0) revert ZeroMinOut();` to both `executeBuybackAndBurn` and `executeBuybackAndBurnQuote`.

### 1.4 `DeployMainnet.s.sol` — Liquid 29-Quote Allowlist
- **Root Cause:** Three xStock quote pairs had very thin stablecoin-side liquidity on X Layer Mainnet `196` (`wHOODx` and `wCOINx` held only a few dollars; `wAMZNx` held about 601 USDG):
  - `wHOODx` (`0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8`)
  - `wCOINx` (`0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e`)
  - `wAMZNx` (`0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90`)
- **Fix (`contracts/script/DeployMainnet.s.sol`):**
  - Updated `_configureQuotes` to configure the **28 deep ERC-20 quotes** (+ WOKB enabled in `DirectLaunchFactory` constructor = **29 liquid quote pairs**), excluding `wHOODx`, `wCOINx`, and `wAMZNx`.

---

## 2. Verification Proofs

### Foundry Unit & Invariant Suite
- **New unit suite (`contracts/test/OKPadV1_1SecurityFixes.t.sol`):** **8/8 passed**
  - `test_FeeRouter_ReceiveAcceptsWokbUnwrap`
  - `test_FeeRouter_ReceiveRejectsDirectOKBFromStranger`
  - `test_FeeRouter_ERC20QuoteBuybackUnwrapsWokbAndBurnsMainToken`
  - `test_FeeRouter_ExecuteBuybackAndBurn_RevertsOnZeroMinOut`
  - `test_FeeRouter_ExecuteBuybackAndBurnQuote_RevertsOnZeroMinOut`
  - `test_LpLocker_CollectFees_ExplicitMinQuoteOutEnforced`
  - `test_LpLocker_CollectFees_TwapFloorBlocksSandwich`
  - `test_LpLocker_CollectFees_TwapFloorPassesWhenFairPrice`
- **Existing unit & invariant suites:** All 20 existing suites passed (`0` failures).

### Live X Layer Mainnet `196` Fork Proof
- **New fork suite (`contracts/test/OKPadV1_1MainnetFork.t.sol`):** **1/1 passed** against `https://rpc.xlayer.tech`
  - Launches `mainToken` (WOKB) + a `USDC`-quoted token on live Uniswap V3 Mainnet `196`, executes real buys/sells, proves `LpLocker.collectFees(posId, type(uint256).max)` reverts `Slippage()`, proves `executeBuybackAndBurnQuote(USDC, 0)` reverts `ZeroMinOut()`, proves direct OKB send reverts `OnlyWokb()`, executes `executeBuybackAndBurnQuote(USDC, 1)` end-to-end (real `USDC → WOKB → IWOKB.withdraw() → FeeRouter.receive() → WOKB → mainToken → burn()`), and confirms `wHOODx`/`wCOINx`/`wAMZNx` are disabled.

### Slither `0.11.6` & EIP-170 Bytecode Sizes
- **Slither:** `0` new High/Critical findings (`slither-reviewed.json` unchanged).
- **Sizes:** `FeeRouter` `9,028 B` (`15,548 B` margin) · `LpLocker` `10,234 B` (`14,342 B` margin) · `DirectLaunchFactory` `22,748 B` (`1,828 B` margin) · `TaxRouter` `5,036 B` (`19,540 B` margin).

### Mainnet `196` Dry-Run Gas Estimate (No `--broadcast`)
```bash
forge script script/DeployMainnet.s.sol --rpc-url https://rpc.xlayer.tech
```
- **`allowedQuoteCount`:** `29`
- **Estimated total gas:** `19,780,770`
- **Estimated max fee per gas:** `0.040000001 gwei` (base fee `0.02 gwei`)
- **Estimated OKB required:** **`0.00079123081978077 OKB`**

---

## 3. V1.1 Mainnet `196` Redeploy & Sourcify Verification Checklist

> **Note:** Because V1 `FeeRouter` and `LpLocker` wiring is permanently locked on-chain, deploying V1.1 requires deploying a fresh wired V1.1 core suite (plus a fresh `HolderDividendFactory` wired to the V1.1 `DirectLaunchFactory` and `FeeRouter`).

1. **Pre-flight:**
   - Confirm deployer wallet holds `>= 0.05 OKB` on X Layer Mainnet `196` (deploy costs `~0.00079 OKB` + `HolderDividendFactory`).
   - Confirm `PLATFORM_TREASURY` env var is set to the treasury address (`0x3679a78B588e75877017875Da74ea62ea966239A`).
2. **Deploy V1.1 Core Suite (when explicitly approved):**
   ```bash
   cd contracts
   forge script script/DeployMainnet.s.sol \
     --rpc-url https://rpc.xlayer.tech \
     --broadcast --verify --verifier sourcify
   ```
3. **Deploy `HolderDividendFactory` wired to V1.1 `FeeRouter` & `DirectLaunchFactory`:**
   ```bash
   forge script script/DeployHolderDividends.s.sol \
     --rpc-url https://rpc.xlayer.tech \
     --broadcast --verify --verifier sourcify
   ```
4. **Verify all 6 V1.1 contracts on Sourcify (`exact_match`):**
   - `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, `HolderDividendFactory`, `HolderDividendPool` (impl).
   - Confirm `https://repo.sourcify.dev/196/<address>` returns `exact_match` for each.
5. **Update manifests, SDK, web, and verifier in a follow-up PR:**
   - Update `deployments/xlayer-196.json`, `deployments/xlayer-196-quotes.json` (29 quotes), `sdk/src/addresses.ts`, `sdk/src/quotes.ts`, `web/lib/config.ts`, `web/lib/quotes.ts`, `scripts/check-manifests.mjs`, and `contracts/script/VerifyMainnet196.s.sol`.
   - Run `node scripts/check-manifests.mjs`, `node web/scripts/check-abi.mjs`, and `forge script script/VerifyMainnet196.s.sol --rpc-url https://rpc.xlayer.tech`.
6. **Redeploy `okpad.family` on Vercel** once the V1.1 address manifest PR merges.
