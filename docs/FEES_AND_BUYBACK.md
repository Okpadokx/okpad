# Fees, Tax Routing & Buyback Accounting

## 1. Launch Fee
- **Amount:** `0.01 OKB` (`10_000_000_000_000_000` wei) per launch.
- **Destination:** Forwarded directly to `platformTreasury` (`0x3679a78B588e75877017875Da74ea62ea966239A`) during `launch()` / `launchQuoted()`.
- **Historical V1 Mainnet Proof:** Across 6 live launches (`OKTEST`, `OKTEST2`, `OKTAX1`, `OKTAX2`, `OKRECIP`, `OKTAX3`), `platformTreasury` received exactly `0.06 OKB`.

## 2. Uniswap V3 Pool Fee (1%) — 70 / 10 / 20 Split
Every pool is created on the `10_000` (1%) Uniswap V3 fee tier. Anyone can trigger `LpLocker.collectFeesForToken(token)` to harvest accumulated LP fees and route them to `FeeRouter`.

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
