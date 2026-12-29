# OKPad Holder Dividends (`HolderDividendFactory` & `HolderDividendPool`)

OKPad's **Holder Dividends** option lets any token creator route **100% of their 70% creator fee share** — including the creator share of optional extra launch tax routed through `TaxRouter` (**TODO-VERIFY** exact `TaxRouter` / extra-tax flow in final V1.5 code) — directly to token holders in native **OKB** and/or the token's **ERC-20 quote asset**, with **no staking required**.

## Product Rule (Binary All-or-Nothing)

| Mode | Creator Wallet | Token Holders (`HolderDividendPool`) | Platform Treasury | Buyback & Burn Reserve |
| --- | --- | --- | --- | --- |
| **Standard Launch** | **70%** | 0% | 10% | 20% |
| **Holder Dividends Enabled** | 0% | **70%** (100% of creator share) | 10% | 20% |

There is no partial split (no 50/50). When a creator enables Holder Dividends at launch, the launch's `feeRecipient` is permanently wired to the token's deterministic `HolderDividendPool`, so 100% of the 70% creator share flows straight to token holders.

## V1.5 Architecture (Automatic Time-Weighted Rounds)

> **V1.5 draft note:** The V1.5 automatic holder dividend contracts are being finalized. Every statement marked **TODO-VERIFY** must be checked against the final compiled contracts, ABI, keeper defaults, and test results before release. For the currently deployed V1.4 staking-based pools, see "V1.4 behavior (currently deployed pools)" below.

### 1. Token Deployment & Transfer Hook (`LaunchpadTokenDeployer` & `LaunchpadToken`)

- **`LaunchpadTokenDeployer`** (new in V1.5) deploys `LaunchpadToken` via `CREATE2` (`deploy(name, symbol, salt)`, `predict(name, symbol, salt)`) under a one-shot `setFactory(address)` lock (`factoryLocked()`). Extracting `LaunchpadToken` creation bytecode out of `DirectLaunchFactory` keeps `DirectLaunchFactory` comfortably under the 24,576-byte EIP-170 runtime limit (**TODO-VERIFY** exact final compiled byte sizes).
- **`LaunchpadToken`** adds a one-shot `setDividendPool(address)` setter (callable only by `DirectLaunchFactory` during `_launch()`) and an `_update(from, to, value)` transfer hook.
  - When Holder Dividends are **disabled** (`dividendPool == address(0)`), the hook does nothing (zero dividend overhead on standard launches).
  - When Holder Dividends are **enabled**, every transfer notifies `HolderDividendPool.onTokenTransfer(from, to, value)` on-chain so holder balances and holding duration are tracked automatically without staking.

### 2. Deterministic Pool Wiring (`HolderDividendFactory`)

- **`HolderDividendFactory`** deploys an immutable `HolderDividendPool` implementation and clones per-token minimal proxies (EIP-1167) via `CREATE2` using `salt = bytes32(uint256(uint160(launchToken)))`.
- **Pre-launch deterministic addressing:**
  1. Predict the launch token address via `DirectLaunchFactory.predictToken(creator, name, symbol, salt)` (delegating to `LaunchpadTokenDeployer.predict`).
  2. Predict the dividend pool address via `HolderDividendFactory.predictPool(predictedToken)`.
  3. Call `DirectLaunchFactory.launch(..., feeRecipient = dividendFactory, ...)` or `launchQuoted(...)`. During `_launch()`, `DirectLaunchFactory` deploys the token, creates and initializes the Uniswap V3 1% pool, locks the full-supply LP NFT in `LpLocker`, deploys the token's `HolderDividendPool` via `HolderDividendFactory.deployPoolForLaunch(token, v3Pool, quote)` (**TODO-VERIFY** exact factory method name), and locks `LaunchpadToken.setDividendPool(pool)` in the same transaction.

### 3. On-Chain Time-Weighted Rounds & Payouts

All round math is computed **100% on-chain** inside `HolderDividendPool`, with zero operator trust over share calculation:

- **Backward-looking rounds:** Rewards are distributed in discrete rounds rather than continuously. When a round closes via `syncRewards()`, accrued fees are credited in full to the holders who held during that round.
- **Time-weighted share:** Each eligible holder's weight for a round is `balance × seconds held since the previous round`. Holding more tokens or holding for more of the round earns a proportionally larger share.
- **Forfeiture on full exit:** A holder who sells or transfers their entire balance (`balance == 0`) before a round closes forfeits their accumulated weight for that round, and that weight is redistributed to the remaining eligible holders. Partial sells keep the weight accumulated so far.
- **No minimums; creator included:** There is no minimum token balance and no minimum holding time. The token creator counts like any other holder if they hold tokens in a non-excluded wallet.
- **Exclusions:** Excluded from earning dividends are:
  - the token's own Uniswap V3 pool;
  - OKPad protocol contracts (**TODO-VERIFY** exact initial exclusion list: e.g., `DirectLaunchFactory`, `LpLocker`, `FeeRouter`, `TaxRouter`, `HolderDividendFactory`, `HolderDividendPool`);
  - burn addresses (`0x0000000000000000000000000000000000000000`, `0x000000000000000000000000000000000000dEaD`, and `0x0000000000000000000000000000000000000001`).
  - Other contracts — such as secondary liquidity pools, token lockers, multisigs, and smart wallets — count as eligible holders. Dynamic exclusion setters (`setExcludedContract`, `excludeV3Pool`) are dropped in V1.5 (**TODO-VERIFY** whether those signatures are removed or retained as reverting no-ops in the final ABI).
- **Zero total weight:** If total eligible weight is `0` when fees arrive, those fees carry over to subsequent rounds rather than being lost or grabbed by a single first buyer.
- **Automatic payouts with on-chain claim fallback:**
  - A permissionless keeper closes a round (calling `syncRewards()`, atomically with `LpLocker.collectFees` where possible) once roughly **$1.50** in fees has accrued, and pushes payouts directly to holders' wallets via `batchClaimFor` / `claimFor`.
  - Per-holder shares under roughly **$0.15** carry over until they reach the payout threshold. Both dollar thresholds are configurable keeper settings (**TODO-VERIFY** final keeper defaults and configuration).
  - **Claim fallback:** Because all accounting lives on-chain, any holder can call `claim()` directly at any time if the keeper is offline or if they prefer to pull rewards themselves.
  - **90-day undeliverable expiry:** Payouts that cannot be delivered automatically (for example, to a contract wallet that rejects transfers) remain claimable on-chain for **90 days**, after which unclaimed expired payouts return to the reward pot (**TODO-VERIFY** exact on-chain constant and reclaim path in final code).
- **View functions (**TODO-VERIFY** final ABI signatures):** `syncRewards()` closes the round. Round views (`roundInfo`, `roundWeight`, `roundCount`) expose current and historical round state, and `streamInfo()` is kept as a compatibility view returning `streamStart = round start` and `streamTotal = streamDistributed = last round amount`.

## Security Properties (V1.5)

1. **Anti-sniping via backward-looking time weight (fixes NEW-M1):** Because a holder's share of a round is proportional to `balance × seconds held` since the previous round closed — and a short on-chain minimum round length acts as an anti-gaming guard (**TODO-VERIFY** exact constant) — buying right before fee collection or round close yields negligible weight compared to holders who held through the round, and selling out immediately forfeits that round's weight.
2. **Zero-weight carry-over (fixes NEW-L1):** If fees arrive while total eligible weight is `0`, they carry over rather than being released in full to a single 1-wei holder.
3. **Zero operator custody or math trust:** The keeper only triggers permissionless on-chain functions (`collectFees`, `syncRewards`, `batchClaimFor`). It cannot alter weights, redirect funds, or freeze claims.
4. **Strict solvency & bounded push gas:** On-chain accounting uses high-precision arithmetic so payouts never exceed rewards received (**TODO-VERIFY** exact precision constant and solvency invariant tests in final code), and keeper push calls use a bounded gas stipend (`PUSH_GAS_LIMIT`, **TODO-VERIFY** exact value) so a reverting recipient cannot block a payout batch.
5. **Reentrancy protection:** All state-mutating external functions use OpenZeppelin `ReentrancyGuard` with Checks-Effects-Interactions and `SafeERC20`.

### V1.4 behavior (currently deployed pools)

On V1.4 (live on X Layer Mainnet `196` prior to V1.5), `HolderDividendPool` required holders to stake tokens and distributed synced rewards immediately to whoever was staked at sync time. The internal review confirmed two consequences on V1.4:

- **NEW-M1 (Medium):** Fees still uncollected in the Uniswap V3 position were not synced by `stake()`. An actor could stake, trigger fee collection and `syncRewards()` in the same block, and unstake in the next block, taking a pro-rata share of fees that built up while others were staked. In the live-fork proof the sniper took `87.29%` of the dividend share.
- **NEW-L1 (Low):** Rewards that arrived while `totalStaked == 0` were released in full at the next sync, so a first staker with `1 wei` could take `100%` of that backlog and exit one block later.

An earlier draft of this document overstated V1.4 protection by claiming incoming stakers "can never capture pre-existing un-synced fees". That only covered fees already routed into `FeeRouter`, not uncollected LP fees. V1.5 replaces the V1.4 staking pool with automatic on-chain time-weighted rounds.

## How to Verify

```bash
cd contracts
forge test --match-path test/OKPadHolderDividends.t.sol -vv
```
