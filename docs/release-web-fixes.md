# Release website fixes

## Price and market cap precision for 6, 8 and 9 decimal pairs

The site stored a token price as whole quote smallest-units per token. On pairs with 6 decimals (USDC, USDG, USDT0), 8 decimals (xBTC) or 9 decimals (xSOL), a low price is often less than one smallest unit, so it rounded down to 0 or lost digits. The price and the market cap then showed 0 or a wrong value, and the dollar values computed from them were wrong too.

Prices and market caps are now stored with 18 extra decimal places. Each token row carries `pricePrecision`, the number of extra places. Rows saved before this change have no `pricePrecision` and are read in their old units. To show a price or market cap in quote units, divide by 10^(quoteDecimals + pricePrecision). 18 decimal pairs (OKB, xETH and the wrapped stocks) show the same values as before.

The fallback chart and the on-chain trade list use the same scale, converted back to quote units.

## Cancelled or replaced wallet transactions

When a wallet cancels a sent transaction, or replaces it with a different one, the replacement can be mined successfully. The site waited for the receipt and treated that success as the original transaction completing.

The receipt check now looks at why a transaction was replaced. A `cancelled` or `replaced` transaction is reported as not completed, even when the replacement succeeded. A `repriced` replacement is the same transaction with a higher fee and still counts as done. A request rejected in the wallet (code 4001) was already reported as cancelled.

This check is shared by launch, launch approvals, buy, sell, trade approvals, creator fee collect and claim, holder dividend claim and sync, and referral save and claim.
