# OKPad V1.5 Live Mainnet Verification & QA (X Layer Mainnet 196)

> **DRAFT — not yet deployed.** Every `TODO_...` placeholder below must be filled from the real V1.5 deployment and live verification records. Every item marked **TODO-VERIFY** depends on the final V1.5 automatic holder dividend / `LaunchpadTokenDeployer` code or on checks that have not run yet. Do not publish this page until all placeholders and TODO-VERIFY items are resolved.

- **Network:** X Layer Mainnet (Chain ID `196`) · RPC `https://rpc.xlayer.tech`
- **Deployed:** TODO_V1_5_DEPLOY_DATE (blocks `TODO_V1_5_DEPLOY_START_BLOCK`–`TODO_V1_5_DEPLOY_END_BLOCK`)
- **Deployer / Owner / Buyback Executor:** TODO_V1_5_DEPLOYER_ADDRESS (expected to match V1.4: `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` — TODO-VERIFY after deployment)
- **Platform Treasury:** TODO_V1_5_TREASURY_ADDRESS (expected to match V1.4: `0x3679a78B588e75877017875Da74ea62ea966239A` — TODO-VERIFY; `DeployMainnet.s.sol` requires `PLATFORM_TREASURY` to be explicitly set — TODO-VERIFY)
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

- **Allowlisted quote pairs:** 29 expected (WOKB + 28 deep ERC-20 quotes) — TODO-VERIFY on-chain `allowedQuoteCount() == 29`
- **Fee split:** `7000` bps creator / `1000` bps treasury / `2000` bps buyback reserve (expected, unchanged) — TODO-VERIFY
- **Launch fee:** `0.01 OKB` (`10000000000000000` wei) (expected, unchanged) — TODO-VERIFY
- **`mainToken`:** expected `0x0000000000000000000000000000000000000000` (unset; `setAndLockMainToken` must not be called on mainnet) — TODO-VERIFY
- **Deployment gas / cost:** TODO_V1_5_DEPLOY_GAS / TODO_V1_5_DEPLOY_COST_OKB

---

## 2. What Changed in V1.5

1. **Cancun EVM target for X Layer 196 (launch fix, commit `5f7a2bd`).** The V1.4 contracts were compiled for the Osaka EVM target and contained the `CLZ` opcode (`0x1e`), which X Layer Mainnet does not support. Launches quoted in anything other than OKB reverted on the live chain with `EVM error: NotActivated`; OKB-quoted launches and trading worked. V1.5 sets `evm_version = "cancun"` and `hardfork = "cancun"` in `contracts/foundry.toml` and pins OpenZeppelin Contracts `v5.7.0` (`cab19933`).
2. **Opcode CI guard.** `scripts/check-evm-opcodes.mjs` runs in CI after `forge build` and fails if the Cancun target is not set, if any V1 contract artifact was compiled for another EVM version, if bytecode exceeds EIP-170 / EIP-3860 limits, or if an unsupported opcode (including `CLZ`) appears.
3. **`LaunchpadTokenDeployer` & `LaunchpadToken` transfer hook (TODO-VERIFY).** `LaunchpadTokenDeployer` extracts `LaunchpadToken` creation bytecode out of `DirectLaunchFactory` (one-shot `setFactory`, `predict`, `deploy`) so `DirectLaunchFactory` stays comfortably below the 24,576-byte EIP-170 limit. `LaunchpadToken` adds a one-shot `setDividendPool` setter and an `_update` transfer hook that notifies `HolderDividendPool.onTokenTransfer` when Holder Dividends are enabled (no-op when disabled).
4. **Deploy script post-deploy checks (TODO-VERIFY).** `DeployMainnet.s.sol` requires `PLATFORM_TREASURY` and asserts the one-shot wiring (`locker.factory`, `tokenDeployer.factory`, `feeRouter.factory`, `feeRouter.locker`, `feeRouter.taxRouter`, `factory.dividendFactory`, `dividendFactory.taxRouter`) and `allowedQuoteCount() == 29`.
5. **Automatic no-staking holder dividends via on-chain time-weighted rounds (TODO-VERIFY).** Replaces V1.4 staking pools with backward-looking time-weighted rounds computed 100% on-chain (`weight = balance × seconds held since the previous round`). Fees are credited in full when `syncRewards()` closes a round; full exit (`balance == 0`) before round close forfeits that round's weight to remaining holders (partial sells keep weight); zero total weight carries fees over; exclusions are fixed to the token's own V3 pool, protocol contracts, and burn addresses (`0x0`, `0xdead`, `0x1`); a permissionless keeper closes rounds around ~$1.50 accrued and pushes payouts to wallets (carrying over shares under ~$0.15) with an on-chain `claim()` fallback and 90-day expiry on undeliverable payouts. Addresses NEW-M1 and NEW-L1. See [`HOLDER_DIVIDENDS.md`](./HOLDER_DIVIDENDS.md).

Not changed in V1.5: NEW-L2 (`LaunchMath` tick approximation for quotes with `startingMc > ~5.5e28`) and NEW-L3 (WOKB `setQuote` metadata vs hardcoded 32 / 100 / 200 OKB ranges). Neither affects the 29 current quotes while the WOKB presets stay unchanged.

---

## 3. Pre-Deployment Checks

| Check | Expected | Result |
| --- | --- | --- |
| `forge build && node scripts/check-evm-opcodes.mjs` | All V1 artifacts (including `LaunchpadTokenDeployer`) target `cancun`, under EIP-170/EIP-3860, no disallowed opcodes | TODO-VERIFY |
| Full non-fork Foundry suite | 0 failed | TODO-VERIFY (record pass count) |
| Full fork suite under `--hardfork cancun` | 0 failed (including 1% fee on all 29 quotes) | TODO-VERIFY (record pass count) |
| NEW-M1 regression (time-weighted round anti-sniping) | Late buyer around fee collection earns only negligible time-weighted share; full exit before round close forfeits round weight | TODO-VERIFY |
| NEW-L1 regression (zero eligible weight carry-over) | Fees arriving with zero eligible weight carry over rather than releasing to a 1-wei first buyer | TODO-VERIFY |
| Automatic payout, `claim()` fallback, and 90-day expiry tests | Keeper push succeeds with bounded gas; reverting receiver stays claimable 90 days then returns to pot | TODO-VERIFY |
| Live `eth_call` simulation of a non-OKB launch with the V1.5 factory bytecode | Succeeds (no `NotActivated`) | TODO-VERIFY |
| Dry-run deployment | Succeeds, no broadcast | TODO-VERIFY |

---

## 4. Live Mainnet E2E Verification

Total live spend: TODO_V1_5_E2E_TOTAL_SPEND_OKB

| Check | Result | Receipt / Address |
| --- | --- | --- |
| Standard OKB-quoted launch | TODO-VERIFY | Token `TODO_V1_5_STD_TOKEN` · Pool `TODO_V1_5_STD_POOL` · LP NFT `#TODO_V1_5_STD_LP_ID` · Tx `TODO_V1_5_STD_LAUNCH_TX` |
| Non-OKB quoted launch (e.g. USDC) — the V1.4 failure case | TODO-VERIFY | Token `TODO_V1_5_QUOTED_TOKEN` · Pool `TODO_V1_5_QUOTED_POOL` · LP NFT `#TODO_V1_5_QUOTED_LP_ID` · Tx `TODO_V1_5_QUOTED_LAUNCH_TX` |
| Atomic automatic-dividend launch | TODO-VERIFY | Token `TODO_V1_5_DIV_TOKEN` · Pool `TODO_V1_5_DIV_POOL` · Dividend pool `TODO_V1_5_DIV_DIVIDEND_POOL` · LP NFT `#TODO_V1_5_DIV_LP_ID` · Tx `TODO_V1_5_DIV_LAUNCH_TX` |
| Buy and sell on a test token | TODO-VERIFY | Buy tx `TODO_V1_5_BUY_TX` · Sell tx `TODO_V1_5_SELL_TX` |
| `LpLocker.collectFees` and 70/10/20 split | TODO-VERIFY | Tx `TODO_V1_5_COLLECT_FEES_TX` · Creator `TODO` wei · Treasury `TODO` wei · Buyback `TODO` wei |
| Automatic dividend round accrual, round close (`syncRewards`), and wallet payout / `claim()` fallback (TODO-VERIFY) | TODO-VERIFY | Round close tx `TODO_V1_5_SYNC_TX` · Payout/claim tx `TODO_V1_5_PAYOUT_TX` |
| `mainToken` remains unset | TODO-VERIFY | `0x0000000000000000000000000000000000000000` expected |
| Explore UI hiding of V1.5 test tokens | TODO-VERIFY | TODO_V1_5_HIDDEN_TEST_TOKENS |
