# Quote Pair Criteria

`DirectLaunchFactory.setQuote` is owner-only. A quote can be enabled only when all three starting market-cap presets are non-zero. Disabling a quote sets `quoteConfig(quote).allowed = false`, which makes `startingMcForQuotePreset` and launches against that quote revert with `QuoteNotAllowed`. The address remains in the `allowedQuotes` list.

## Standard required of an enabled quote

An enabled quote is expected to be a standard ERC-20 on X Layer Mainnet (196):

1. **Standard ERC-20 transfers.** `transfer` and `transferFrom` move exactly the requested amount.
2. **Non-rebasing.** Balances do not change except by transfers, mints, or burns. Rebasing balances would desynchronize the single-sided V3 position.
3. **No fee-on-transfer.** The pool and routers account for the amount sent. A transfer fee would make minted liquidity and swap accounting diverge from the requested amount.
4. **Live Uniswap V3 liquidity.** The quote needs a usable V3 route so quote-denominated buyback balances can be converted toward WOKB. `FeeRouter` tries direct pools at fee tiers 500, 3000, and 10000, then hops through USDC, USDG, or USDT0.
5. **Known decimals.** Decimals are stored in `quoteConfig` and used for preset sizing.

## Currently configured quotes

The live V1.2 factory is configured with **29** quotes: OKB (WOKB), xBTC, xETH, xSOL, USDC, USDG, USDT0, and 22 wrapped tokenized equities. The machine-readable list is [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json). Details are in [`QUOTES.md`](./QUOTES.md).

WOKB is enabled in the factory constructor with presets `32`, `100`, and `200` OKB.
