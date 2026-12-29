# Fee Model

OKPad routes collected trading fees and optional extra tax through `FeeRouter` on X Layer Mainnet (chain 196).

## Launch fee

Each `launch` or `launchQuoted` call must send at least `0.01 OKB` (`10000000000000000` wei). The factory forwards that launch fee to `platformTreasury` (`0x3679a78B588e75877017875Da74ea62ea966239A`).

For a WOKB launch, any native value above `0.01 OKB` is an initial buy. For a non-WOKB quote, `msg.value` must equal the launch fee exactly.

## 70 / 10 / 20 split

`FeeRouter.previewSplit(feeAmount)` computes:

```text
treasuryShare = feeAmount * 1000 / 10000
buybackShare  = feeAmount * 2000 / 10000
creatorShare  = feeAmount - treasuryShare - buybackShare
```

Treasury and buyback use integer floor division. Any 1 or 2 wei remainder stays with the creator, so:

```text
creatorShare + treasuryShare + buybackShare == feeAmount
```

| Share | Basis points | Recipient |
| --- | --- | --- |
| Creator | 7000, plus floor dust | `feeRecipientOf(token)` |
| Treasury | 1000 | `platformTreasury` |
| Buyback | 2000 | `pendingBuybackOKB` or `pendingBuybackQuote` |

The same split applies to native OKB fees (`routeFee`) and ERC-20 quote fees (`routeFeeToken`).

## Buyback reserve while the main token is unset

`mainToken` is `0x0000000000000000000000000000000000000000` and `mainTokenLocked` is `false` until the owner calls `setAndLockMainToken` once.

Until that lock:

- The 20% buyback share accumulates in `pendingBuybackOKB` (or `pendingBuybackQuote` for ERC-20 quotes).
- On V1.5, `pokeBuyback()` and `convertQuoteToBuyback(address quote)` revert with `MainTokenNotLocked`. On V1.4, the executor-only `executeBuybackAndBurn` and `executeBuybackAndBurnQuote` reverted the same way.
- Creator and treasury shares remain claimable.

After the main token is locked, V1.5 buybacks run as paced clips: `pokeBuyback()` swaps a clip of the OKB reserve for the main token and transfers the bought tokens to the dead address `0x000000000000000000000000000000000000dEaD`, and `convertQuoteToBuyback(address quote)` converts a clip of a quote reserve to OKB for later buybacks.

## Optional extra tax

A launch may set `extraTaxBps` from `0` to `500` (0% to 5%). The value is stored in `DirectLaunchFactory.extraTaxBpsOf` and has no setter. `TaxRouter` applies it on `buyWithOkb`, `buyWithQuote`, and `sellForQuote`, then routes the tax through `FeeRouter` with the same 70/10/20 split.

See also [`FEES_AND_BUYBACK.md`](./FEES_AND_BUYBACK.md).
