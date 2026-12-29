# Fees, Tax Routing & Buyback Accounting

## 1. Launch Fee
- **Amount:** `0.01 OKB` (`10_000_000_000_000_000` wei) per launch.
- **Destination:** Forwarded directly to `platformTreasury` (`0x3679a78B588e75877017875Da74ea62ea966239A`) during `launch()` / `launchQuoted()`.
- **Historical V1 Mainnet Proof:** Across 6 live launches (`OKTEST`, `OKTEST2`, `OKTAX1`, `OKTAX2`, `OKRECIP`, `OKTAX3`), `platformTreasury` received exactly `0.06 OKB`.

## 2. Uniswap V3 Pool Fee (1%) — 70 / 10 / 20 Split
Every pool is created on the `10_000` (1%) Uniswap V3 fee tier. Anyone can trigger `LpLocker.collectFeesForToken(token)` to harvest accumulated LP fees and route them to `FeeRouter`. On V1.5 Holder Dividends tokens, `LpLocker` accepts collection only from the token's dividend pool. For V1.5 Holder Dividends tokens, anyone can instead call the pool's `syncRewards()`, which collects the fees.

`FeeRouter.previewSplit(uint256 feeAmount)` computes:

```solidity
treasuryShare = (feeAmount * 1000) / 10_000; // 10%
buybackShare  = (feeAmount * 2000) / 10_000; // 20%
creatorShare  = feeAmount - treasuryShare - buybackShare; // 70% + any 1-2 wei floor dust
```

### Conservation Guarantee
For every `feeAmount >= 0`:
- `creatorShare + treasuryShare + buybackShare == feeAmount` (zero wei lost to rounding).
- Verified across 1,000 Foundry fuzz runs, 16,384 stateful invariant calls, and live X Layer Mainnet `196` transactions.

## 3. Optional Immutable Extra Tax (`0..500` bps)
At launch time, a creator may configure `extraTaxBps` between `0` and `500` bps (0%–5%).
- Stored immutably in `DirectLaunchFactory.extraTaxBpsOf[token]`.
- Enforced on trades routed through `TaxRouter.buyWithOkb`, `TaxRouter.buyWithQuote`, and `TaxRouter.sellForQuote`.
- Routed into `FeeRouter` with the exact same `70% / 10% / 20%` split.
- Note: Launch-time initial buys execute atomically inside `DirectLaunchFactory` and do not incur `extraTaxBps`.

Current V1.4 fee-split proofs are recorded in [`docs/V1_4_MAINNET_VERIFICATION.md`](./V1_4_MAINNET_VERIFICATION.md). Earlier V1.3 proofs are in [`docs/V1_3_MAINNET_VERIFICATION.md`](./V1_3_MAINNET_VERIFICATION.md).

### Historical V1 Mainnet `196` Verified Split Proof (`OKTAX3`, 300 bps)
- **50% Sell via `TaxRouter.sellForQuote`** (`0xc0bb093d25572e5102e3438f21e85bdd00a9ba8956df1b38ab4e7c9e7d2edb86`):
  - Gross WOKB out: `2,450,280,450,033,647` wei
  - 3% tax routed: `73,508,413,501,009` wei
  - Split: `51,455,889,450,708` creator (70%) + `7,350,841,350,100` treasury (10%) + `14,701,682,700,201` buyback (20%) = exact total
- **LP Fee Collection via `LpLocker.collectFeesForToken`** (`0xb9277cda54b57af5a6107343f1a541e929782b3cbf6315fbefe3ab6fd6bb5800`):
  - Total OKB routed: `74,502,503,041,292` wei
  - Split: `52,151,752,128,905` creator (70%) + `7,450,250,304,129` treasury (10%) + `14,900,500,608,258` buyback (20%) = exact total

## 4. Buyback & Burn Reserve
- The 20% buyback share accumulates in `FeeRouter.pendingBuybackOKB` (or `pendingBuybackQuote[quote]` for non-OKB quotes).
- While `mainTokenLocked == false`, `executeBuybackAndBurn()` reverts with `MainTokenNotLocked()` and funds remain safely segregated on `FeeRouter`.
- Once the platform main token is locked via one-shot `setAndLockMainToken(address)`, only the owner-set `buybackExecutor` can call `executeBuybackAndBurn(amountIn, minTokensOut)` to market-buy and burn the main token on Uniswap V3.
- **V1.5 treasury sweeps:** `FeeRouter.claimTreasuryFees()` and `claimTreasuryFeesQuote(address quote)` can be called by anyone. They always send the accrued treasury share to the immutable `platformTreasury`, so the payout bot can forward treasury fees without holding any treasury authority.

### V1.5 Automatic Buyback & Burn

<!-- BUYBACK-PARAMS:START. Automatic buyback parameters are still under review. To change a value, edit only the rows between BUYBACK-PARAMS:START and BUYBACK-PARAMS:END and the matching rows in docs/CONTRACTS.md. Values marked TODO-BUYBACK may change after review. -->

On V1.5, once the owner has locked the platform main token with the one-shot `setAndLockMainToken(address)`, anyone can trigger buybacks of that token. Buybacks are not executed inside `routeFee`.

- **`pokeBuyback()`** (permissionless) buys the main token with OKB from `pendingBuybackOKB` on its 1% WOKB pool and sends the bought tokens to `BURN_ADDRESS` = `0x000000000000000000000000000000000000dEaD`. `totalSupply` stays `1,000,000,000`; the dead-address balance is excluded from circulating supply. The executor-only `executeBuybackAndBurn` / `executeBuybackAndBurnQuote` fallback paths also send bought tokens to `0x…dEaD`.
- **Cooldown:** at most one `pokeBuyback()` per `buybackCooldown` (default 15 minutes <!-- TODO-BUYBACK -->).
- **Pacing:** each call spends a clip of `pendingBuybackOKB / (buybackPacingWindow / buybackCooldown)`, raised to `minBuybackOkb` if smaller and capped at `maxBuybackOkb` and at the pending balance. Defaults: pacing window 5 days <!-- TODO-BUYBACK -->, minimum 0.05 OKB <!-- TODO-BUYBACK -->, maximum 25 OKB <!-- TODO-BUYBACK -->. If pending OKB is below `minBuybackOkb`, the call reverts with `BelowBuybackThreshold()`.
- **Price guard:** the pool's spot price must be within `buybackMaxDeviationBps` (default 3% <!-- TODO-BUYBACK -->) of the pool's TWAP over `buybackTwapWindow` (default 30 minutes <!-- TODO-BUYBACK -->). The swap uses a `sqrtPriceLimitX96` derived from that TWAP, so a partial fill stops at the band and any unspent OKB returns to `pendingBuybackOKB` for a later buyback. The output must also be at least the TWAP-based minimum. If the TWAP is unavailable or covers less than `buybackMinTwapWindow` (default 5 minutes <!-- TODO-BUYBACK -->), the call reverts with `TwapUnavailable()`. A price outside the band reverts with `PriceOutOfRange()`. In every revert case the funds stay in the reserve.
- **Caller reward:** the caller receives the smaller of `buybackCallerReward` (default 0.0005 OKB <!-- TODO-BUYBACK -->) and `buybackCallerRewardMaxBps` (default 1% <!-- TODO-BUYBACK -->) of the OKB actually spent, paid from the clip. If the caller cannot receive OKB, the reward returns to `pendingBuybackOKB`.
- **Quote conversion:** `convertQuoteToBuyback(address quote)` (permissionless) converts a paced clip of `pendingBuybackQuote[quote]` to OKB through an owner-configured direct `quote/WOKB` V3 pool, under the same cooldown (tracked per quote) and TWAP guard, and adds the OKB, minus the caller reward, to `pendingBuybackOKB`. It reverts with `QuoteRouteNotConfigured()` if no route is set for the quote.
- **Oracle growth:** `growMainPoolOracle(uint16 targetCardinality)` is permissionless and expands the main pool's observation slots.
- **Views:** `nextBuybackAmount()`, `canPokeBuyback()`, `lastBuybackTime()`, `totalBuybackCallerRewardsPaid()`, `totalQuoteOkbConverted()`, and `quoteConversionRoutes(quote)`.
- **Adjustable parameters:** the schedule, caller reward, price guard, and quote conversion routes can be changed by the `FeeRouter` owner within fixed on-chain bounds. See the access-control matrix in [`CONTRACTS.md`](./CONTRACTS.md).

| Parameter | Default | Owner-settable bounds |
| --- | --- | --- |
| `buybackCooldown` | 15 minutes <!-- TODO-BUYBACK --> | 1 minute to 1 day |
| `buybackPacingWindow` | 5 days <!-- TODO-BUYBACK --> | 1 hour to 30 days, and at least the cooldown |
| `minBuybackOkb` | 0.05 OKB <!-- TODO-BUYBACK --> | at least 0.001 OKB, and at most `maxBuybackOkb` |
| `maxBuybackOkb` | 25 OKB <!-- TODO-BUYBACK --> | at most 500 OKB |
| `buybackCallerReward` | 0.0005 OKB <!-- TODO-BUYBACK --> | at most 0.01 OKB |
| `buybackCallerRewardMaxBps` | 1% <!-- TODO-BUYBACK --> | at most 2% |
| `buybackTwapWindow` | 30 minutes <!-- TODO-BUYBACK --> | at most 2 hours, and at least `buybackMinTwapWindow` |
| `buybackMinTwapWindow` | 5 minutes <!-- TODO-BUYBACK --> | at least 5 minutes |
| `buybackMaxDeviationBps` | 3% <!-- TODO-BUYBACK --> | 1% to 10% |

<!-- BUYBACK-PARAMS:END -->
