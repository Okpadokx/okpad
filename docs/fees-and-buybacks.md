# Fees and Buybacks

## Launch Fee

Every launch pays `0.01 OKB` (`launchFeeOKB` in [`DirectLaunchFactory.sol`](../contracts/src/DirectLaunchFactory.sol)) directly to the immutable `platformTreasury` address (`0x3679a78B588e75877017875Da74ea62ea966239A`).

## 70 / 10 / 20 Protocol Fee Split

Every pool uses the Uniswap V3 `1%` (`10000`) fee tier. When fees are collected via [`LpLocker.sol`](../contracts/src/LpLocker.sol) or taxed swaps execute via [`TaxRouter.sol`](../contracts/src/TaxRouter.sol), [`FeeRouter.sol`](../contracts/src/FeeRouter.sol) splits each fee amount:

```solidity
treasuryShare = (feeAmount * 1000) / 10_000;            // 10%
buybackShare  = (feeAmount * 2000) / 10_000;            // 20%
creatorShare  = feeAmount - treasuryShare - buybackShare; // 70% (+ up to 2 wei rounding remainder)
```

`creatorShare + treasuryShare + buybackShare == feeAmount` for every input. Verified by fuzz and invariant tests in [`OKPadFeeRouter.t.sol`](../contracts/test/OKPadFeeRouter.t.sol) and [`FeeRouterInvariant.t.sol`](../contracts/test/FeeRouterInvariant.t.sol).

- **Standard launch:** 70% accrues to the creator's `feeRecipient` claimable balance in `FeeRouter`.
- **Holder Dividends launch:** 70% accrues to the token's `HolderDividendPool` (0% to the creator wallet).
- **OKPad treasury:** 10% of collected pool fees, plus each launch fee, goes to `platformTreasury`. The treasury supports builders who launch on OKPad, including grants and boosts for promising projects, covers running costs such as servers, RPC, audits and keeper gas, and is used to grow the launchpad.
- **Buyback Reserve:** 20% accrues to `pendingBuybackOKB` (for OKB fees) or `pendingBuybackQuote[quote]` (for non-OKB quote fees).

## Optional Token Tax (0% to 5%)

A creator can set an immutable `extraTaxBps` between `0` and `500` (0% to 5%) at launch.

- `TaxRouter` collects the tax on `buyWithOkb`, `buyWithQuote`, and `sellForQuote` and routes it into `FeeRouter` with the same 70/10/20 split ([test](../contracts/test/OKPadTaxRouter.t.sol)).
- **Direct Uniswap swaps skip the tax.** Because `LaunchpadToken` is a standard ERC-20 without transfer-fee logic, anyone who swaps directly against the Uniswap V3 pool bypasses `TaxRouter` and pays only the 1% Uniswap pool fee.

## Automatic Buyback and Burn

Buybacks are permissionless and TWAP-guarded in [`FeeRouter.sol`](../contracts/src/FeeRouter.sol):

1. **Main token lock:** Until the owner calls one-shot `setAndLockMainToken(address)`, `pokeBuyback()` and `convertQuoteToBuyback(address)` revert with `MainTokenNotLocked()`. `mainToken` is currently unset on V1.6 and V1.5. Each version has its own `FeeRouter`, its own reserve and its own main-token setting.
2. **Quote conversion:** Anyone can call `convertQuoteToBuyback(address quote)` to convert a paced clip of `pendingBuybackQuote[quote]` to WOKB over the locked 1-hop or 2-hop Uniswap V3 route.
3. **Buyback and burn:** Anyone can call `pokeBuyback()` to swap a paced clip of `pendingBuybackOKB` into the locked `mainToken` and transfer the bought tokens to `0x000000000000000000000000000000000000dEaD`. Buybacks do not reduce `totalSupply`.
4. **Price protection:** Both functions compare the spot price against the most conservative of a long TWAP (up to `buybackTwapWindow`) and three slices of the last 3 minutes (V1.5: one 3-minute TWAP), enforce a `sqrtPriceLimitX96` partial-fill limit, and revert with `PriceOutOfRange()` if the pool price is manipulated against the buyer ([test](../contracts/test/AutoBuyback.t.sol)).
5. **Caller reward:** Callers receive a bounded OKB gas incentive (`buybackCallerRewardOkb`, capped by `buybackCallerRewardMaxBps`).

Live mainnet verification of `convertQuoteToBuyback` and `pokeBuyback` on a standalone V1.5 test deployment is recorded in [V1.5 Mainnet Verification](./v1-5-mainnet-verification.md#5-live-automatic-buyback-verification) (including burn transaction [`0x6e6340e9...54a3a`](https://www.oklink.com/xlayer/tx/0x6e6340e9e8c9d6978bd6996d6f4c9b055bb7aa587b13fe9e5554b21e55354a3a)).
