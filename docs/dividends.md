# Holder Dividends

Holder Dividends route 100% of a token's 70% creator fee share to token holders automatically. **Holders do not stake.** Holding the token in a regular wallet or smart wallet accrues dividend weight automatically on every transfer.

Source: [`HolderDividendFactory.sol`](../contracts/src/HolderDividendFactory.sol), [`HolderDividendPool.sol`](../contracts/src/HolderDividendPool.sol), [`LaunchpadToken.sol`](../contracts/src/LaunchpadToken.sol).

## How Rounds Work

1. **Balance-time tracking:** `LaunchpadToken` notifies `HolderDividendPool.onTokenTransfer(from, to, amount)` after each transfer. The pool accumulates each holder's `balance * secondsHeld` within the active round.
2. **Excluded addresses:** These addresses do not earn dividends: `address(0)`, `address(1)`, `0x...dEaD`, the pool itself, `HolderDividendFactory`, the token's Uniswap V3 pool, `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, the Uniswap SwapRouter and position manager, and `TaxRouter` ([source](../contracts/src/HolderDividendPool.sol), [factory](../contracts/src/HolderDividendFactory.sol)).
3. **Syncing rewards:** Anyone (or the keeper bot) can call `syncRewards()`. It collects LP fees from `LpLocker`, claims the pool's share from `FeeRouter`, and records any newly received quote-asset balance.
4. **Closing a round:** `syncRewards()` also closes the active round once it is at least `MIN_ROUND_DURATION` (300 seconds) old and the waiting rewards and total weight are non-zero ([source](../contracts/src/HolderDividendPool.sol)). There is no separate `closeRound()` function. The pool records the round's total weight and reward, then starts the next round.
5. **Claiming:** Holders call `claim()` to withdraw all of their earned quote asset (OKB or the token's ERC-20 quote asset). Anyone can also call `claimFor(address)` or `batchClaimFor(address[])` to send rewards to holders. No keeper is required; holders can trigger `syncRewards()` and `claim()` directly ([source](../contracts/src/HolderDividendPool.sol), [test](../contracts/test/OKPadHolderDividends.t.sol)).

## Worked Example in Numbers

Suppose a 24-hour (86,400-second) round collects **10 OKB** in holder dividends, and only two wallets hold the token outside the LP pool:

- **Alice** holds `1,000,000` tokens for the full 24 hours (`86,400` seconds).
- **Bob** buys `3,000,000` tokens halfway through the round and holds them for the last 12 hours (`43,200` seconds).

Their balance-time weights for the round are:

| Holder | Balance | Time Held | Balance-Time Weight | Share of Round | Payout |
| --- | --- | --- | --- | --- | --- |
| Alice | 1,000,000 | 86,400 s | 86,400,000,000 | 40.0% | 4.0 OKB |
| Bob | 3,000,000 | 43,200 s | 129,600,000,000 | 60.0% | 6.0 OKB |
| **Total** | — | — | **216,000,000,000** | **100.0%** | **10.0 OKB** |

If **Carol** buys `9,000,000` tokens 1 second before the round closes, her balance-time weight is `9,000,000 * 1 = 9,000,000`, which is `0.004%` of the round (`0.0004 OKB`), far below the 1% pool swap fee she paid to enter.

## Known Edge Case: Late Buyers and Released Parked Fees

Balance-time resets at the start of each new round. If a large batch of token-side fees was parked in `LpLocker` (for example because the pool TWAP was temporarily unavailable) and is swapped and synced into a **freshly started** round, a buyer who holds tokens from the beginning of that new round receives a share proportional to their balance-time in the new round, not the older round when those fees were originally generated. V1.6 limits this: the holders' share of parked fees is released gradually over 24 hours (`PARKED_STREAM_DURATION`). On V1.5 it arrives at once. See [Known Risks](./risks.md) for details.

## Legacy V1.4 Note

Superseded V1.4 dividend pools required explicit `stake()` and `unstake()`. V1.5 removed staking completely, and V1.6 has none either.
