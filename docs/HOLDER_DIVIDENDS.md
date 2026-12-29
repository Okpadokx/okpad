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

## Security Guarantees

1. **Flash-Loan Proof:** `unstake()` reverts with `SameBlockUnstake` if `block.number <= lastStakeBlock[msg.sender]`, making single-transaction flash-loan dividend sniping impossible.
2. **Anti-Sandwich Staking:** Both `stake()` and `unstake()` automatically sync accrued `FeeRouter` fees to existing stakers *before* mutating balances, so incoming stakers can never capture pre-existing un-synced fees.
3. **O(1) Gas Accounting & Strict Solvency:** Uses Synthetix-style `accRewardPerShare` scaled by `1e27` with 512-bit `Math.mulDiv` and `Math.Rounding.Ceil` reserve accounting so `totalClaimed + sum(pending) + undistributed <= totalReceived` holds under every sequence of operations.
4. **Zero-Staker Queueing:** Rewards arriving while `totalStaked == 0` are safely queued in `undistributed` (no division by zero, no permanently lost funds) and distributed once stakers enter.
5. **Anti-DoS Asset Bounding:** Only native OKB (`address(0)`) and verified `FeeRouter` / `DirectLaunchFactory` quote assets can be tracked (hard-capped at `MAX_REWARD_ASSETS = 8`).
6. **Reentrancy Protection:** All state-mutating external functions use OpenZeppelin `ReentrancyGuard` with Checks-Effects-Interactions and `SafeERC20`.

## Verification

- **Unit tests:** `contracts/test/OKPadHolderDividends.t.sol` (10 tests covering CREATE2 prediction, pro-rata wei splits, zero-staker queueing, multi-asset OKB + ERC-20 claims, unstake/restake preservation, flash-loan blocking, anti-sandwich staking, reentrancy, and dust handling).
- **Stateful invariant tests:** `contracts/test/OKPadHolderDividendsInvariant.t.sol` (3 invariants verified across 128 runs / 8,192 randomized calls with 0 reverts).
- **Live X Layer Mainnet (`196`) fork test:** `contracts/test/OKPadHolderDividendsFork.t.sol` (launches a token through the live deployed Mainnet `DirectLaunchFactory`, swaps on Uniswap V3, collects fees through live `LpLocker` & `FeeRouter`, syncs into `HolderDividendPool`, and proves stakers claim their exact pro-rata share of the 70% creator fees).
