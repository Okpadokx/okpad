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

Current V1.5 fee-split proofs are recorded in [`docs/V1_5_MAINNET_VERIFICATION.md`](./V1_5_MAINNET_VERIFICATION.md). Historical proofs for the superseded V1.4 are in [`docs/V1_4_MAINNET_VERIFICATION.md`](./V1_4_MAINNET_VERIFICATION.md). Earlier V1.3 proofs are in [`docs/V1_3_MAINNET_VERIFICATION.md`](./V1_3_MAINNET_VERIFICATION.md).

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
- While `mainTokenLocked == false`, the V1.5 buyback calls `pokeBuyback()` and `convertQuoteToBuyback(address quote)` revert with `MainTokenNotLocked()` and funds remain safely segregated on `FeeRouter`.
- Once the platform main token is locked via one-shot `setAndLockMainToken(address)`, anyone can trigger paced buybacks with `pokeBuyback()` and convert quote reserves to OKB with `convertQuoteToBuyback(address quote)`. On the superseded V1.4, buybacks were executor-only `executeBuybackAndBurn` / `executeBuybackAndBurnQuote` calls; V1.5 removes that executor path. See "V1.5 Automatic Buyback & Burn" below.
- **V1.5 treasury sweeps:** `FeeRouter.claimTreasuryFees()` and `claimTreasuryFeesQuote(address quote)` can be called by anyone. They always send the accrued treasury share to the immutable `platformTreasury`, so the payout bot can forward treasury fees without holding any treasury authority.

### V1.5 Automatic Buyback & Burn

**Live verification:** On Dec 29, 2026, all 24 automatic buyback checks passed on a separate X Layer Mainnet test deployment built from the same source as V1.5. The live V1.5 `FeeRouter` had no main token set after that test. See [`V1_5_MAINNET_VERIFICATION.md`](./V1_5_MAINNET_VERIFICATION.md#5-live-automatic-buyback-verification).

<!-- BUYBACK-PARAMS:START. Values below are taken from `contracts/src/FeeRouter.sol`. To change a value, edit only the rows between BUYBACK-PARAMS:START and BUYBACK-PARAMS:END and the matching rows in docs/CONTRACTS.md. -->

On V1.5, once the owner has locked the platform main token with the one-shot `setAndLockMainToken(address)`, anyone can trigger buybacks of that token. Buybacks are not executed inside `routeFee`. V1.5 has no buyback executor: `buybackExecutor`, `setBuybackExecutor`, `executeBuybackAndBurn`, and `executeBuybackAndBurnQuote` are removed, so `pokeBuyback()` and `convertQuoteToBuyback(address quote)` are the only buyback paths.

- **`pokeBuyback()`** (permissionless) buys the main token with OKB from `pendingBuybackOKB` on its 1% WOKB pool and sends the bought tokens to `BURN_ADDRESS` = `0x000000000000000000000000000000000000dEaD`. Buybacks do not reduce `totalSupply`; tokens at the dead address are excluded from circulating supply.
- **Before the lock:** while `mainTokenLocked == false`, `pokeBuyback()` and `convertQuoteToBuyback()` revert with `MainTokenNotLocked()`, and the reserves stay on `FeeRouter`.
- **Cooldown:** at most one `pokeBuyback()` per `buybackCooldown` (default 15 minutes). A call before the cooldown ends reverts with `CooldownNotElapsed()`. Each quote has its own conversion cooldown, tracked in `quoteConversionRoutes(quote).lastConvertTime`.
- **Linear pacing:** each `pokeBuyback()` spends a clip computed by `nextBuybackAmount()`. The clip is `budget / (buybackPacingWindow / buybackCooldown)`, raised to `minBuybackOkb` if smaller and capped at `maxBuybackOkb` and at the pending balance. With the defaults, `5 days / 15 minutes` = 480 intervals, so each clip is about 1/480 of the epoch budget. The budget is the `pendingBuybackOKB` snapshotted at the first buyback of an epoch (`buybackEpochStart`, `buybackEpochBudget`). If the pending balance grows above that snapshot during the epoch, the budget is raised to the new balance. A new epoch starts on the first buyback after `buybackPacingWindow` has passed since `buybackEpochStart`. Defaults: pacing window 5 days, minimum 0.05 OKB, maximum 25 OKB. If pending OKB is below `minBuybackOkb`, `nextBuybackAmount()` returns 0 and `pokeBuyback()` reverts with `BelowBuybackThreshold()`.
- **Dual-window TWAP price guard:** the guard reads two TWAPs from the pool in one `observe()` call: a long TWAP over the available history, capped at `buybackTwapWindow` (default 30 minutes), and a short TWAP over `SHORT_TWAP_WINDOW` (3 minutes). It anchors on whichever of the two is more conservative for the buy, so a stale 30-minute TWAP after a price drop cannot be used against the reserve. If the pool's oldest observation is younger than `buybackMinTwapWindow` (default 5 minutes), or the TWAP cannot be read, the call reverts with `TwapUnavailable()`. The long TWAP uses the available window between `buybackMinTwapWindow` and `buybackTwapWindow`, so it can be shorter than the configured window.
- **One-sided check:** the call reverts with `PriceOutOfRange()` if the spot price would give less than the TWAP-based output by more than `buybackMaxDeviationBps` (default 3%). Favorable prices are allowed. The swap itself cannot move past the unfavorable limit, because it uses a `sqrtPriceLimitX96` derived from the anchor; a partial fill stops at that limit and any unspent OKB returns to `pendingBuybackOKB`. After the swap, the output must be at least the anchor-based minimum, otherwise the call reverts with `Slippage()`. `canPokeBuyback()` applies the same one-sided check.
- **Minimum fill:** if the swap spends less than `minBuybackOkb / 4` (0.0125 OKB at the default), or less than the swap amount when that is smaller, `pokeBuyback()` reverts with `PartialFillTooSmall()`. If no main tokens are received, it reverts with `Slippage()`. Because the whole call reverts, the cooldown is not consumed.
- **Caller reward:** the caller receives the smaller of `buybackCallerReward` (default 0.00005 OKB) and `buybackCallerRewardMaxBps` (default 0.5%) of the OKB actually spent. The reward is reserved from the clip before the swap, and any unused part of the reservation returns to `pendingBuybackOKB`. If either setting is 0, no reward is paid. On `pokeBuyback()`, if the caller cannot receive OKB, the reward returns to `pendingBuybackOKB`.
- **Quote conversion:** `convertQuoteToBuyback(address quote)` (permissionless) converts a clip of `pendingBuybackQuote[quote]` to OKB along an owner-configured route, under the same cooldown (per quote) and dual-window TWAP guard. The clip is `pending / (buybackPacingWindow / buybackCooldown)`, raised to the route's `minQuoteAmount`, capped at `maxQuoteAmount` when that is nonzero, and capped at the pending balance. If pending is below `minQuoteAmount`, the call reverts with `BelowBuybackThreshold()`. It reverts with `QuoteRouteNotConfigured()` if no route is set for the quote.
  - A route is either 1-hop (`quote` → WOKB) or 2-hop (`quote` → `intermediate` → WOKB). Each hop is checked against its own pool's dual-window TWAP using the route's `maxDeviationBps`, and reverts with `PriceOutOfRange()` or `Slippage()` the same way as `pokeBuyback()`.
  - On a 2-hop route, the second hop must spend all of the intermediate tokens received from the first hop; otherwise the call reverts with `PartialFillTooSmall()`. If the intermediate token has its own direct route with a smaller `maxDeviationBps`, the second hop uses that smaller limit.
  - The first hop must spend at least `minQuoteAmount / 4` (at least 1, and at most the clip), otherwise the call reverts with `PartialFillTooSmall()`.
  - The caller reward is computed from the OKB received and paid out of it; the rest is unwrapped to OKB and added to `pendingBuybackOKB`. If the caller cannot receive OKB, no reward is paid and all of the OKB is added to `pendingBuybackOKB`.
  - `DeployMainnet.s.sol` configures 25 routes at deployment: 3 direct routes (USDC, USDG, USDT0 → WOKB) and 22 two-hop routes (16 through USDG and 6 through USDC). wGOOGLx, wMSTRx, and wCRCLx have no liquid route as of Dec 29, 2026 and are left unconfigured, so their quote reserves stay in `pendingBuybackQuote` until a route is added for them. See [`DEPLOYMENT_RUNBOOK.md`](./DEPLOYMENT_RUNBOOK.md).
  - **Route lock:** `DeployMainnet.s.sol` calls the one-shot `lockQuoteConversionRoutes()` after configuring the routes. After that, the pools of a configured route cannot be changed. The owner can pause a route (`setQuoteRoutePaused`, or `setQuoteConversionRoute` with `poolFee = 0`, which keeps the pools) and resume it, and can update its `maxDeviationBps`, `minQuoteAmount`, and `maxQuoteAmount` within their bounds. A paused route, or a 2-hop route whose intermediate route is paused, makes `convertQuoteToBuyback` revert with `QuoteRoutePaused()`. Adding a route for an unconfigured quote requires `proposeQuoteConversionRoute`, a 48-hour public delay (`QUOTE_ROUTE_DELAY`), and `executeQuoteConversionRoute`; the owner can cancel the proposal meanwhile. Routes require `maxQuoteAmount >= minQuoteAmount > 0`.
- **Oracle cardinality:** `setAndLockMainToken` tries to grow the main pool's observation slots to `DEFAULT_ORACLE_CARDINALITY` (600, about 10 minutes at 1 second per block). Anyone can call `growMainPoolOracle(uint16 targetCardinality)` to grow them further, for example to `TARGET_ORACLE_CARDINALITY` (2000, about 33 minutes, enough for the full 30-minute TWAP). Configuring a quote route also tries to grow each route pool to 600.
- **Views:** `nextBuybackAmount()`, `canPokeBuyback()`, `lastBuybackTime()`, `buybackEpochStart()`, `buybackEpochBudget()`, `totalBuybackCallerRewardsPaid()`, `totalQuoteOkbConverted()`, and `quoteConversionRoutes(quote)`.
- **Adjustable parameters:** the schedule, caller reward, price guard, and quote conversion routes can be changed by the `FeeRouter` owner within fixed on-chain bounds. See the access-control matrix in [`CONTRACTS.md`](./CONTRACTS.md).

| Parameter | Default | Owner-settable bounds |
| --- | --- | --- |
| `buybackCooldown` | 15 minutes | 1 minute to 1 day |
| `buybackPacingWindow` | 5 days | 1 hour to 30 days, and at least 10 times the cooldown |
| `minBuybackOkb` | 0.05 OKB | at least 0.001 OKB, and at most `maxBuybackOkb` |
| `maxBuybackOkb` | 25 OKB | at most 500 OKB |
| `buybackCallerReward` | 0.00005 OKB | at most 0.01 OKB |
| `buybackCallerRewardMaxBps` | 0.5% | at most 2% |
| `buybackTwapWindow` | 30 minutes | at most 2 hours, and at least `buybackMinTwapWindow` |
| `buybackMinTwapWindow` | 5 minutes | at least 5 minutes |
| `buybackMaxDeviationBps` | 3% | 1% to 10% |
| Route `maxDeviationBps` | set per route (0.5% to 1.5% in the deployment script) | 0.25% to 10% |

<!-- BUYBACK-PARAMS:END -->
