# OKPad V1.5 Live Mainnet Verification & QA (X Layer Mainnet 196)

> **DRAFT — not yet deployed.** Every `TODO_...` placeholder below must be filled from the real V1.5 deployment and live verification records. Items marked **Pending deployment** can only be confirmed by the live deployment. Source-level facts below were checked against the integrated V1.5 contracts at `7ed68bd`.

- **Network:** X Layer Mainnet (Chain ID `196`) · RPC `https://rpc.xlayer.tech`
- **Deployed:** TODO_V1_5_DEPLOY_DATE (blocks `TODO_V1_5_DEPLOY_START_BLOCK`–`TODO_V1_5_DEPLOY_END_BLOCK`)
- **Deployer / Owner / Buyback Executor:** TODO_V1_5_DEPLOYER_ADDRESS (expected to match V1.4: `0xf9CA8656f11e9F867363fD42A737C6837244bA1A`; confirm after deployment)
- **Platform Treasury:** TODO_V1_5_TREASURY_ADDRESS (expected to match V1.4: `0x3679a78B588e75877017875Da74ea62ea966239A`; confirm after deployment. `DeployMainnet.s.sol` requires `PLATFORM_TREASURY` via `vm.envAddress` and requires it to equal `0x3679a78B588e75877017875Da74ea62ea966239A`)
- **Supersedes:** OKPad V1.4 (blocks `79,791,453`–`79,791,529`; see [`V1_4_MAINNET_VERIFICATION.md`](./V1_4_MAINNET_VERIFICATION.md))
- **Source commit:** TODO_V1_5_SOURCE_COMMIT (includes launch fix `5f7a2bd` and TODO_V1_5_DIVIDEND_FIX_COMMIT)

---

## 1. Deployed Contracts

| Contract | Address | Block | Deployment Tx | Sourcify (196) |
| --- | --- | ---: | --- | --- |
| `FeeRouter` | `TODO_V1_5_FEE_ROUTER_ADDRESS` | `TODO_V1_5_FEE_ROUTER_BLOCK` | `TODO_V1_5_FEE_ROUTER_TX` | TODO_V1_5_FEE_ROUTER_SOURCIFY |
| `LpLocker` | `TODO_V1_5_LP_LOCKER_ADDRESS` | `TODO_V1_5_LP_LOCKER_BLOCK` | `TODO_V1_5_LP_LOCKER_TX` | TODO_V1_5_LP_LOCKER_SOURCIFY |
| `LaunchpadTokenDeployer` | `TODO_V1_5_TOKEN_DEPLOYER_ADDRESS` | `TODO_V1_5_TOKEN_DEPLOYER_BLOCK` | `TODO_V1_5_TOKEN_DEPLOYER_TX` | TODO_V1_5_TOKEN_DEPLOYER_SOURCIFY |
| `DirectLaunchFactory` | `TODO_V1_5_FACTORY_ADDRESS` | `TODO_V1_5_FACTORY_BLOCK` | `TODO_V1_5_FACTORY_TX` | TODO_V1_5_FACTORY_SOURCIFY |
| `TaxRouter` | `TODO_V1_5_TAX_ROUTER_ADDRESS` | `TODO_V1_5_TAX_ROUTER_BLOCK` | `TODO_V1_5_TAX_ROUTER_TX` | TODO_V1_5_TAX_ROUTER_SOURCIFY |
| `HolderDividendFactory` | `TODO_V1_5_DIVIDEND_FACTORY_ADDRESS` | `TODO_V1_5_DIVIDEND_FACTORY_BLOCK` | `TODO_V1_5_DIVIDEND_FACTORY_TX` | TODO_V1_5_DIVIDEND_FACTORY_SOURCIFY |
| `HolderDividendPool` (impl) | `TODO_V1_5_DIVIDEND_POOL_IMPL_ADDRESS` | `TODO_V1_5_DIVIDEND_POOL_IMPL_BLOCK` | `TODO_V1_5_DIVIDEND_POOL_IMPL_TX` | TODO_V1_5_DIVIDEND_POOL_IMPL_SOURCIFY |

- **Allowlisted quote pairs:** 29 expected (WOKB + 28 deep ERC-20 quotes) — `DeployMainnet.s.sol` asserts `allowedQuoteCount() == 29`; confirm on-chain after deployment
- **Fee split:** `7000` bps creator / `1000` bps treasury / `2000` bps buyback reserve (expected, unchanged) — confirm on-chain after deployment
- **Launch fee:** `0.01 OKB` (`10000000000000000` wei) (expected, unchanged) — confirm on-chain after deployment
- **`mainToken`:** expected `0x0000000000000000000000000000000000000000` (unset; `setAndLockMainToken` must not be called on mainnet) — confirm on-chain after deployment
- **Deployment gas / cost:** TODO_V1_5_DEPLOY_GAS / TODO_V1_5_DEPLOY_COST_OKB

---

## 2. What Changed in V1.5

1. **Cancun EVM target for X Layer 196 (launch fix, commit `5f7a2bd`).** The V1.4 contracts were compiled for the Osaka EVM target and contained the `CLZ` opcode (`0x1e`), which X Layer Mainnet does not support. Launches quoted in anything other than OKB reverted on the live chain with `EVM error: NotActivated`; OKB-quoted launches and trading worked. V1.5 sets `evm_version = "cancun"` and `hardfork = "cancun"` in `contracts/foundry.toml` and pins OpenZeppelin Contracts `v5.7.0` (`cab19933`).
2. **Opcode CI guard.** `scripts/check-evm-opcodes.mjs` runs in CI after `forge build` and fails if the Cancun target is not set, if any V1 contract artifact was compiled for another EVM version, if bytecode exceeds EIP-170 / EIP-3860 limits, or if an unsupported opcode (including `CLZ`) appears.
3. **`LaunchpadTokenDeployer` & `LaunchpadToken` transfer hook.** `LaunchpadTokenDeployer` extracts `LaunchpadToken` creation bytecode out of `DirectLaunchFactory` (one-shot `setFactory`, `predict`, `deploy`) so `DirectLaunchFactory` stays comfortably below the 24,576-byte EIP-170 limit (`DirectLaunchFactory` runtime 15,922 bytes; `LaunchpadTokenDeployer` 5,088 bytes). `LaunchpadToken` adds a one-shot `setDividendPool` setter and an `_update` transfer hook that notifies `HolderDividendPool.onTokenTransfer` when Holder Dividends are enabled (no-op when disabled).
4. **Deploy script post-deploy checks.** `DeployMainnet.s.sol` requires `PLATFORM_TREASURY` and asserts the one-shot wiring (`locker.factory`, `tokenDeployer.factory`, `feeRouter.factory`, `feeRouter.locker`, `feeRouter.taxRouter`, `factory.dividendFactory`, `dividendFactory.taxRouter`) and `allowedQuoteCount() == 29`.
5. **Automatic no-staking holder dividends via on-chain time-weighted rounds.** Replaces V1.4 staking pools with backward-looking time-weighted rounds computed 100% on-chain (`weight = balance × seconds held since the previous round`). Fees are credited in full when `syncRewards()` closes a round; full exit (`balance == 0`) before round close forfeits that round's weight to remaining holders (partial sells keep weight); zero total weight carries fees over; a round closes only after 300 seconds and only once waiting rewards reach the pool's `minRoundReward` floor; exclusions are fixed to burn addresses (`0x0`, `0x1`, `0xdead`), the dividend pool, `HolderDividendFactory`, the token's own V3 pool, `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `SwapRouter02`, the V3 position manager, and `TaxRouter`; for dividend tokens, LP fees are collected only through the pool's `syncRewards()`; a permissionless keeper closes rounds around ~$1.50 accrued and pushes payouts to wallets (carrying over shares under ~$0.15) with an on-chain `claim()` fallback and 90-day expiry on undeliverable payouts. Addresses NEW-M1 and NEW-L1. See [`HOLDER_DIVIDENDS.md`](./HOLDER_DIVIDENDS.md).

Not changed in V1.5: NEW-L2 (`LaunchMath` tick approximation for quotes with `startingMc > ~5.5e28`) and NEW-L3 (WOKB `setQuote` metadata vs hardcoded 32 / 100 / 200 OKB ranges). Neither affects the 29 current quotes while the WOKB presets stay unchanged.

---

## 3. Pre-Deployment Checks

| Check | Expected | Result |
| --- | --- | --- |
| `forge build && node scripts/check-evm-opcodes.mjs` | All V1 artifacts (including `LaunchpadTokenDeployer`) target `cancun`, under EIP-170/EIP-3860, no disallowed opcodes | Pass on source `7ed68bd` (all 9 V1 contracts); rerun on the release commit |
| Full non-fork Foundry suite | 0 failed | 278 passed, 0 failed on source `7ed68bd`; rerun on the release commit |
| Full fork suite under `--hardfork cancun` | 0 failed (including 1% fee on all 29 quotes) | 36 passed, 0 failed on source `7ed68bd` (`--fork-url https://xlayerrpc.okx.com --hardfork cancun`); rerun on the release commit |
| NEW-M1 regression (time-weighted round anti-sniping) | Late buyer around fee collection earns only negligible time-weighted share; full exit before round close forfeits round weight | Pass on source `7ed68bd` (`test_AntiSniping_MinRoundLength_And_LateBuyer`, `test_FullExit_ForfeitsRoundWeight_ToOtherHolders`) |
| NEW-L1 regression (zero eligible weight carry-over) | Fees arriving with zero eligible weight carry over rather than releasing to a 1-wei first buyer | Pass on source `7ed68bd` (`test_ZeroHolder_CarriesFees_And_ResetsClockOnFirstBuyer`) |
| Automatic payout, `claim()` fallback, and 90-day expiry tests | Keeper push succeeds with bounded gas; reverting receiver stays claimable 90 days then returns to pot | Pass on source `7ed68bd` (`test_UndeliverablePayout_90DayExpiry_IsolatedFromFreshRewards`, `test_BatchClaimFor_Native_ResistsGasGriefAndReturnBomb`, `test_BatchClaimFor_ERC20_FailingRevertFalseUsdtAndReturnBomb`) |
| Permissionless treasury sweep | Anyone can call `claimTreasuryFees` / `claimTreasuryFeesQuote`; funds go only to `platformTreasury` | Pass on source `7ed68bd` (`test_TreasurySweep_PermissionlessNativeAndQuote_OnlyTreasuryReceivesFunds`) |
| Automatic buyback suite | Permissionless TWAP-guarded `pokeBuyback` / `convertQuoteToBuyback`; bought tokens sent to `0x…dEaD` | Pass on source `1ecd7ef` (buyback integrated on top of `7ed68bd`): non-fork 292/292, fork 40/40 including `AutoBuyback.t.sol` 14/14 and `AutoBuybackFork.t.sol` 4/4; parameters still under review |
| Live `eth_call` simulation of a non-OKB launch with the V1.5 factory bytecode | Succeeds (no `NotActivated`) | Pending deployment |
| Dry-run deployment | Succeeds, no broadcast | Pending deployment |

---

## 4. Live Mainnet E2E Verification

Total live spend: TODO_V1_5_E2E_TOTAL_SPEND_OKB

| Check | Result | Receipt / Address |
| --- | --- | --- |
| Standard OKB-quoted launch | Pending deployment | Token `TODO_V1_5_STD_TOKEN` · Pool `TODO_V1_5_STD_POOL` · LP NFT `#TODO_V1_5_STD_LP_ID` · Tx `TODO_V1_5_STD_LAUNCH_TX` |
| Non-OKB quoted launch (e.g. USDC) — the V1.4 failure case | Pending deployment | Token `TODO_V1_5_QUOTED_TOKEN` · Pool `TODO_V1_5_QUOTED_POOL` · LP NFT `#TODO_V1_5_QUOTED_LP_ID` · Tx `TODO_V1_5_QUOTED_LAUNCH_TX` |
| Atomic automatic-dividend launch | Pending deployment | Token `TODO_V1_5_DIV_TOKEN` · Pool `TODO_V1_5_DIV_POOL` · Dividend pool `TODO_V1_5_DIV_DIVIDEND_POOL` · LP NFT `#TODO_V1_5_DIV_LP_ID` · Tx `TODO_V1_5_DIV_LAUNCH_TX` |
| Buy and sell on a test token | Pending deployment | Buy tx `TODO_V1_5_BUY_TX` · Sell tx `TODO_V1_5_SELL_TX` |
| `LpLocker.collectFees` and 70/10/20 split | Pending deployment | Tx `TODO_V1_5_COLLECT_FEES_TX` · Creator `TODO` wei · Treasury `TODO` wei · Buyback `TODO` wei |
| Automatic dividend round accrual, round close (`syncRewards`), and wallet payout / `claim()` fallback  | Pending deployment | Round close tx `TODO_V1_5_SYNC_TX` · Payout/claim tx `TODO_V1_5_PAYOUT_TX` |
| `mainToken` remains unset | Pending deployment | `0x0000000000000000000000000000000000000000` expected |
| Explore UI hiding of V1.5 test tokens | Pending deployment | TODO_V1_5_HIDDEN_TEST_TOKENS |
