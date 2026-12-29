# OKPad Holder Dividends (`HolderDividendFactory` & `HolderDividendPool`)

OKPad's **Holder Dividends** option lets any token creator route **100% of their 70% creator fee share** directly to token holders in native **OKB** or the token's **ERC-20 quote asset**, with **no staking required**. This includes the creator share of the optional extra launch tax: `TaxRouter` forwards collected tax to `FeeRouter` with the launch's `feeRecipient`, which is the token's `HolderDividendPool` when Holder Dividends are enabled, and `HolderDividendPool.syncRewards()` picks up both `FeeRouter` claims and any direct transfers to the pool by balance delta.

## Product Rule (Binary All-or-Nothing)

| Mode | Creator Wallet | Token Holders (`HolderDividendPool`) | Platform Treasury | Buyback & Burn Reserve |
| --- | --- | --- | --- | --- |
| **Standard Launch** | **70%** | 0% | 10% | 20% |
| **Holder Dividends Enabled** | 0% | **70%** (100% of creator share) | 10% | 20% |

There is no partial split (no 50/50). When a creator enables Holder Dividends at launch, the launch's `feeRecipient` is permanently wired to the token's deterministic `HolderDividendPool`, so 100% of the 70% creator share flows straight to token holders.

## V1.5 Architecture (Automatic Time-Weighted Rounds)

> **Status:** The V1.5 automatic holder dividend design below is checked against the integrated V1.5 contracts (integration commit `7ed68bd`). V1.5 is live on X Layer Mainnet (`196`). V1.4 is superseded; for its existing staking-based pools, see "V1.4 behavior (superseded pools)" below.

### 1. Token Deployment & Transfer Hook (`LaunchpadTokenDeployer` & `LaunchpadToken`)

- **`LaunchpadTokenDeployer`** (new in V1.5) deploys `LaunchpadToken` via `CREATE2` (`deploy(name, symbol, salt)`, `predict(name, symbol, salt)`) under a one-shot, owner-only `setFactory(address)` lock (`factoryLocked()`). `deploy` requires `factoryLocked && msg.sender == factory`. Extracting `LaunchpadToken` creation bytecode out of `DirectLaunchFactory` keeps `DirectLaunchFactory` well under the 24,576-byte EIP-170 runtime limit: at `7ed68bd`, `DirectLaunchFactory` compiles to **15,922 bytes** (8,654 bytes of margin), `LaunchpadTokenDeployer` to **5,088 bytes**, and `LaunchpadToken` to **2,422 bytes**.
- **`LaunchpadToken`** adds a one-shot `setDividendPool(address)` setter (callable only by `DirectLaunchFactory`, and only once) and an `_update(from, to, value)` transfer hook.
  - When Holder Dividends are **disabled** (`dividendPool == address(0)`), the hook does nothing (zero dividend overhead on standard launches).
  - When Holder Dividends are **enabled**, every transfer notifies `HolderDividendPool.onTokenTransfer(from, to, value)` on-chain so holder balances and holding duration are tracked automatically without staking. `onTokenTransfer` makes no external calls, is not gated by `nonReentrant`, and is written so that valid token transfers never revert.

### 2. Deterministic Pool Wiring (`HolderDividendFactory`)

- **`HolderDividendFactory`** deploys an immutable `HolderDividendPool` implementation and clones per-token minimal proxies (EIP-1167) via `CREATE2` using `salt = bytes32(uint256(uint160(launchToken)))`. Its constructor takes `(owner, feeRouter, launchFactory, lpLocker, swapRouter, positionManager, v3Factory, wokb)`, and the owner wires `TaxRouter` once with `setTaxRouter(address)`.
- **Pre-launch deterministic addressing:**
  1. Predict the launch token address via `DirectLaunchFactory.predictToken(creator, name, symbol, salt)` (delegating to `LaunchpadTokenDeployer.predict`).
  2. Predict the dividend pool address via `HolderDividendFactory.predictPool(predictedToken)`.
  3. Call `DirectLaunchFactory.launch(..., feeRecipient = dividendFactory, ...)` or `launchQuoted(...)`. During `_launch()`, `DirectLaunchFactory` deploys the token, creates and initializes the Uniswap V3 1% pool, locks the full-supply LP NFT in `LpLocker`, deploys the token's `HolderDividendPool` via `HolderDividendFactory.deployPoolForLaunch(token, v3Pool, quote)` (callable only by the launch factory), checks that the deployed pool equals the predicted recipient, and locks `LaunchpadToken.setDividendPool(pool)` in the same transaction. The hook is wired before any initial buy, so no non-excluded address can hold tokens before tracking starts.
- `deployPoolForLaunch` reverts with `TaxRouterNotSet()` if `setTaxRouter` has not been called, so `TaxRouter` is always excluded from new pools. `DeployMainnet.s.sol` deploys the automatic `HolderDividendFactory`, calls `setTaxRouter`, and asserts `dividendFactory.taxRouter()` after deployment.

### 3. On-Chain Time-Weighted Rounds & Payouts

All round math is computed **100% on-chain** inside `HolderDividendPool`:

- **Backward-looking rounds:** Rewards are distributed in discrete rounds rather than continuously. When a round closes via `syncRewards()`, accrued fees are credited in full to the holders who held during that round.
- **Time-weighted share:** Each eligible holder's weight for a round is `balance × seconds held since the previous round`. Holding more tokens or holding for more of the round earns a proportionally larger share.
- **Forfeiture on full exit:** A holder who sells or transfers their entire balance (`balance == 0`) before a round closes forfeits their accumulated weight for that round, and that weight is redistributed to the remaining eligible holders. Partial sells keep the weight accumulated so far.
- **No minimums; creator included:** There is no minimum token balance and no minimum holding time. The token creator counts like any other holder if they hold tokens in a non-excluded wallet.
- **Single reward asset per pool:** Each pool pays in exactly one asset: native OKB for OKB-quoted launches, or the token's ERC-20 quote asset otherwise. An ERC-20 pool rejects direct native OKB (`NativeNotAccepted()`).
- **Exclusions:** Excluded from earning dividends are the burn addresses (`0x0000000000000000000000000000000000000000`, `0x0000000000000000000000000000000000000001`, and `0x000000000000000000000000000000000000dEaD`), the dividend pool itself, `HolderDividendFactory`, the token's own Uniswap V3 pool, `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `SwapRouter02`, the Uniswap V3 position manager, and `TaxRouter`.
  - Other contracts — such as secondary liquidity pools, token lockers, multisigs, and smart wallets — count as eligible holders.
  - Exclusions are fixed when the pool is initialized. `setExcludedContract(address, bool)` and `excludeV3Pool(address)` remain in the ABI for compatibility but always revert with `ExclusionManagementDisabled()`.
- **Zero total weight:** If total eligible weight is `0` when fees arrive, those fees carry over to subsequent rounds rather than being lost or grabbed by a single first buyer.
- **Round close conditions:** `syncRewards()` is permissionless. It first collects the token's LP fees through `LpLocker.collectFeesForToken(launchToken)` and pulls the pool's accrued creator fees from `FeeRouter`, then closes the active round and credits the waiting fees in full if all of the following hold:
  - at least `MIN_ROUND_DURATION` = **300 seconds (5 minutes)** has passed since the round started (an anti-gaming guard);
  - the waiting rewards are at least the pool's `minRoundReward`, an on-chain floor derived at initialization as the launch factory's preset-0 starting market cap divided by `4,000` (about $0.55–$0.75 depending on the quote; `0.008 OKB` for OKB pools), with a minimum of `1`;
  - the round's total weight is greater than `0`.
  - `syncRewards()` requires at least `MIN_COLLECT_GAS` = `1,500,000` gas on entry and forwards all available gas to `LpLocker`. It ignores only the exact `NothingToCollect()` revert; any out-of-gas or unexpected collection revert aborts with `CollectionFailed()`, so a round never closes without collecting.
  - For dividend tokens, `LpLocker` accepts `collectFees` / `collectFeesForToken` only from the token's `HolderDividendPool`, so LP fee collection for these tokens happens through `syncRewards()`.
- **Automatic payouts with on-chain claim fallback:**
  - An off-chain keeper closes a round once roughly **$1.50** in fees has accrued, and pushes payouts directly to holders' wallets via `batchClaimFor(address[])` (or `claimFor(address)` for a single holder). Every keeper call is permissionless, so anyone can perform the same actions.
  - Per-holder shares under roughly **$0.15** carry over until they reach the payout threshold. Both dollar thresholds are configurable keeper settings (`roundCloseUsd: 1.5` and `holderPayoutUsd: 0.15` in the keeper's `thresholds.json`, converted per quote asset). The keeper sends `syncRewards()` with at least 2,000,000 gas and pushes payouts in batches of 50 by default.
  - The ~$1.50 round-close threshold counts the holder share (70%) of fees. The separate collection trigger counts all uncollected LP fees, and the keeper sweeps treasury fees only when an asset's accrued treasury balance reaches about $0.15 (the holder payout threshold). Keeper source and configuration are in [`keeper/README.md`](../keeper/README.md).
  - The keeper also closes-and-collects when uncollected LP fees alone reach about $1.50, so treasury and buyback fees keep flowing even if a dividend round stays open, collects LP fees for standard (non-dividend) tokens at the same threshold, reclaims expired undeliverable payouts, and sweeps accrued treasury fees (see [`FEES_AND_BUYBACK.md`](./FEES_AND_BUYBACK.md)).
  - **Claim fallback:** Because all accounting lives on-chain, any holder can call `claim()` directly at any time if the keeper is offline or if they prefer to pull rewards themselves. `claim()` and `claimFor(address)` send with full gas.
  - **90-day undeliverable expiry:** If an automatic push fails (for example, a contract wallet that rejects transfers), the failed amount is isolated in `failedPayoutOf(user)` with a non-resetting timestamp and stays claimable on-chain for `EXPIRY_DURATION` = **90 days**. After that, anyone can return it to the reward pot with `reclaimExpired(address)` or `batchReclaimExpired(address[])`. Rewards earned after a failed push are kept separate and do not age toward expiry. Rewards that were never pushed do not expire.
- **View functions:** `syncRewards()` closes the round. `roundCount()` returns the number of completed rounds, `roundInfo(roundId)` returns a completed round's snapshot (`rewardPerWeight`, `accAtEnd`, `startTime`, `endTime`, `totalWeight`, `distributed`), `currentRoundInfo()` returns the active round and last-round summary, `roundWeight(user)` returns a holder's live weight and the live total weight, and `failedPayoutOf(user)` returns an isolated failed payout. `streamInfo()` is kept as a compatibility view returning `streamStart = current round start` and `streamTotal = streamDistributed = last completed round amount`. `MIN_ROUND_DURATION()` and `STREAM_DURATION()` both return `300`.

## Security Properties (V1.5)

1. **Anti-sniping via backward-looking time weight (fixes NEW-M1):** Because a holder's share of a round is proportional to `balance × seconds held` since the previous round closed, and a round cannot close less than `MIN_ROUND_DURATION` (300 seconds) after it started or with less than `minRoundReward` waiting, buying right before fee collection or round close yields negligible weight compared to holders who held through the round, and selling out immediately forfeits that round's weight. The `minRoundReward` floor blocks resetting a round with a 1-wei donation.
2. **Zero-weight carry-over (fixes NEW-L1):** If fees arrive while total eligible weight is `0`, they carry over rather than being released in full to a single 1-wei holder.
3. **No keeper custody:** The keeper only triggers permissionless on-chain functions (`syncRewards`, `batchClaimFor`, `batchReclaimExpired`, `LpLocker.collectFeesForToken`, `FeeRouter.claimTreasuryFees*`, `FeeRouter.convertQuoteToBuyback`, `FeeRouter.pokeBuyback`). It cannot alter weights, redirect funds, or freeze claims.
4. **Strict solvency & bounded push gas:** Round accounting uses `ACC_PRECISION = 1e36` with 512-bit `mulDiv` and an exact remainder carry (`rewardRemainder`), so payouts never exceed rewards received. The `invariant_StrictSolvency` invariant and multi-decimal solvency tests cover this. Push payouts use bounded gas: `PUSH_GAS_LIMIT = 100,000` for native OKB and `PUSH_ERC20_GAS_LIMIT = 150,000` for ERC-20 quotes, so a reverting recipient cannot block a batch. `batchClaimFor` skips users with zero pending rewards before settling them, which preserves sub-1-wei accrual across rounds.
5. **Reentrancy protection:** State-mutating external functions use OpenZeppelin `ReentrancyGuardTransient` with Checks-Effects-Interactions and `SafeERC20`. The transfer hook itself is not reentrancy-gated so token transfers are never blocked by an in-progress pool call.

### V1.4 behavior (superseded pools)

On the superseded V1.4 deployment (X Layer Mainnet `196`), `HolderDividendPool` required holders to stake tokens and distributed synced rewards immediately to whoever was staked at sync time. The internal review confirmed two consequences on V1.4:

- **NEW-M1 (Medium):** Fees still uncollected in the Uniswap V3 position were not synced by `stake()`. An actor could stake, trigger fee collection and `syncRewards()` in the same block, and unstake in the next block, taking a pro-rata share of fees that built up while others were staked. In the live-fork proof the sniper took `87.29%` of the dividend share.
- **NEW-L1 (Low):** Rewards that arrived while `totalStaked == 0` were released in full at the next sync, so a first staker with `1 wei` could take `100%` of that backlog and exit one block later.

An earlier draft of this document overstated V1.4 protection by claiming incoming stakers "can never capture pre-existing un-synced fees". That only covered fees already routed into `FeeRouter`, not uncollected LP fees. V1.5 replaces the V1.4 staking pool with automatic on-chain time-weighted rounds.

## How to Verify

```bash
cd contracts
forge test --match-path test/OKPadHolderDividends.t.sol -vv
forge test --match-path test/OKPadHolderDividendsInvariant.t.sol -vv
forge test --match-path test/V1_5AutoDividendsE2EFork.t.sol --fork-url https://xlayerrpc.okx.com --hardfork cancun -vv
```
