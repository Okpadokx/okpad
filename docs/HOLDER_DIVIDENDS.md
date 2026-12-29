# OKPad Holder Dividends (`HolderDividendFactory` & `HolderDividendPool`)

OKPad's **Holder Dividends** add-on lets any token creator route **100% of their 70% creator fee share** directly to token holders as claimable dividends — in native **OKB** and/or the token's **ERC-20 quote asset** — without redeploying or altering V1 core contracts.

## Product Rule (Binary All-or-Nothing)

| Mode | Creator Wallet | Token Stakers (`HolderDividendPool`) | Platform Treasury | Buyback & Burn Reserve |
| --- | --- | --- | --- | --- |
| **Standard Launch** | **70%** | 0% | 10% | 20% |
| **Holder Dividends Enabled** | 0% | **70%** (100% of creator share) | 10% | 20% |

There is no partial split (no 50/50). When a creator enables Holder Dividends at launch, the launch's `feeRecipient` is set to the `HolderDividendFactory`, which deploys and attaches the token's deterministic `HolderDividendPool` in the launch transaction, so 100% of the 70% creator share flows straight to stakers.

## Architecture

- **`HolderDividendFactory`** deploys an immutable `HolderDividendPool` implementation and clones per-token minimal proxies (EIP-1167) via `CREATE2` using `salt = bytes32(uint256(uint160(launchToken)))`.
- **Pre-launch deterministic addressing:**
  1. Predict the launch token address via `DirectLaunchFactory.predictToken(creator, name, symbol, salt)`.
  2. Predict the dividend vault address via `HolderDividendFactory.predictPool(predictedToken)`.
  3. Call `DirectLaunchFactory.launch(..., feeRecipient = dividendFactory, ...)` or `launchQuoted(...)`. `DirectLaunchFactory` detects `feeRecipient == dividendFactory()` (once the dividend factory is locked) and deploys and attaches the token's `HolderDividendPool` in the same transaction via `ensurePool(token)`, so the stored `feeRecipientOf(token)` is the pool.
- **V1 & V2 compatibility:** Works natively with live X Layer Mainnet (`196`) V1.4 `FeeRouter` (`0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8`) and `DirectLaunchFactory` (`0xB168b75fb978f0133A414F75a351142eF78Af874`), and reuses the exact same contract surface in V2.

## Security Properties

> **V1.5 note:** Items 2–4 describe the 24-hour linear reward streaming planned for V1.5. The streaming change in `HolderDividendPool` is still being finalized, so every statement marked **TODO-VERIFY** must be re-checked against the final code and its test results before release. On the currently deployed V1.4 pools, rewards are released in full at sync time (see "V1.4 behavior" below).

1. **Same-block flash-loan guard:** `unstake()` reverts with `SameBlockUnstake` if `block.number <= lastStakeBlock[msg.sender]`, so a stake and unstake cannot happen in the same transaction or block. This guard alone does not stop an actor who stays staked for one block; V1.5 relies on reward streaming (item 2) for that.
2. **24-hour linear reward streaming (V1.5, TODO-VERIFY):** Rewards synced into the pool are not paid out instantly. Each reward asset (native OKB and each tracked ERC-20 quote) streams linearly to the stakers present over `STREAM_DURATION = 24 hours`. A staker earns only the portion of the stream released while they are staked, so staking for one block earns only the fraction of the stream released during that block, rather than a full pro-rata share of the batch. This is the fix for the 1-block sniping of uncollected LP fees (NEW-M1) found on V1.4.
   - **Folding:** When new rewards of at least 1% of the unstreamed remainder arrive during an active stream, the remainder and the new rewards start a fresh 24-hour stream together.
   - **Small incoming amounts:** While a stream is active, incoming rewards below 1% of the unstreamed remainder wait in `undistributed` and stream after the active period ends, or once the queued amount reaches 1%. This stops small permissionless syncs from repeatedly extending the stream.
   - **Sync before balance changes:** `stake()` and `unstake()` sync and checkpoint rewards before changing balances, so a new staker does not receive rewards that were already released to earlier stakers.
3. **Zero-staker handling (V1.5, TODO-VERIFY):** Rewards that arrive while `totalStaked == 0` are held in `undistributed`. When staking resumes, they start a fresh 24-hour stream instead of being released at once, which addresses the 1-wei first-staker capture (NEW-L1) found on V1.4. When the last staker exits, active streams pause and their unstreamed remainder returns to `undistributed`.
4. **Claimable vs. streaming amounts (V1.5, TODO-VERIFY):** `pendingRewards`, `pendingRewardsToken`, and `previewPendingRewards` return the amount vested so far and claimable now. Rewards still streaming, and fees not yet synced from `FeeRouter`, are not included. `streamState(asset)` and `rewardPerToken(asset)` expose the stream schedule.
5. **O(1) Gas Accounting & Strict Solvency:** Uses `accRewardPerShare` scaled by `1e27` with 512-bit `Math.mulDiv` and `Math.Rounding.Ceil` reserve accounting so payouts never exceed rewards received. TODO-VERIFY: confirm the solvency invariant holds for the streaming accounting in the final code.
6. **Anti-DoS Asset Bounding:** Only native OKB (`address(0)`) and verified `FeeRouter` / `DirectLaunchFactory` quote assets can be tracked (hard-capped at `MAX_REWARD_ASSETS = 8`).
7. **Reentrancy Protection:** All state-mutating external functions use OpenZeppelin `ReentrancyGuard` with Checks-Effects-Interactions and `SafeERC20`.

### V1.4 behavior (currently deployed pools)

On V1.4, synced rewards were distributed immediately to whoever was staked at sync time. The internal review confirmed two consequences:

- **NEW-M1 (Medium):** Fees still uncollected in the Uniswap V3 position were not synced by `stake()`. An actor could stake, trigger fee collection and `syncRewards()` in the same block, and unstake in the next block, taking a pro-rata share of fees that built up while others were staked. In the live-fork proof the sniper took `87.29%` of the dividend share.
- **NEW-L1 (Low):** A first staker with `1 wei` could take 100% of rewards that arrived while nobody was staked.

Earlier versions of this page said incoming stakers "can never capture pre-existing un-synced fees". That statement covered only fees already routed into `FeeRouter` and was incorrect for uncollected LP fees; it has been removed.

## Verification

- **Unit tests:** `contracts/test/OKPadHolderDividends.t.sol` (CREATE2 prediction, pro-rata wei splits, zero-staker queueing, multi-asset OKB + ERC-20 claims, unstake/restake preservation, same-block unstake blocking, reward sync before staking, reentrancy, and dust handling). TODO-VERIFY: update the test count and coverage list for the V1.5 streaming changes.
- **Stateful invariant tests:** `contracts/test/OKPadHolderDividendsInvariant.t.sol` (3 invariants verified across 128 runs / 8,192 randomized calls with 0 reverts).
- **Live X Layer Mainnet (`196`) fork test:** `contracts/test/OKPadHolderDividendsFork.t.sol` (launches a token through the live deployed Mainnet `DirectLaunchFactory`, swaps on Uniswap V3, collects fees through live `LpLocker` & `FeeRouter`, syncs into `HolderDividendPool`, and checks that stakers receive their share of the 70% creator fees). TODO-VERIFY: update this description for the V1.5 streaming behavior and its NEW-M1 / NEW-L1 fork regressions.
- **V1.5 streaming regression suite (TODO-VERIFY):** `contracts/test/V1_5DividendStreaming.t.sol` (NEW-M1 and NEW-L1 regressions, folding, small-amount stream extension, multi-decimal solvency fuzzing, and a streaming solvency invariant).
