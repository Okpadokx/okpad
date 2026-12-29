# Quote Pair Criteria

`DirectLaunchFactory.setQuote` is owner-only. A quote can be enabled only when all three starting market-cap presets are non-zero. Disabling a quote sets `quoteConfig(quote).allowed = false`, which makes `startingMcForQuotePreset` and launches against that quote revert with `QuoteNotAllowed`. The address remains in the `allowedQuotes` list.

## Standard required of an enabled quote

An enabled quote is expected to be a standard ERC-20 on X Layer Mainnet (196):

1. **Standard ERC-20 transfers.** `transfer` and `transferFrom` move exactly the requested amount.
2. **Non-rebasing.** Balances do not change except by transfers, mints, or burns. Rebasing balances would desynchronize the single-sided V3 position.
3. **No fee-on-transfer.** The pool and routers account for the amount sent. A transfer fee would make minted liquidity and swap accounting diverge from the requested amount.
4. **Live Uniswap V3 liquidity.** The quote needs a usable V3 route so quote-denominated buyback balances can be converted toward WOKB. On V1.5, `convertQuoteToBuyback(address quote)` uses only the route the owner configured for that quote with `setQuoteConversionRoute`: either a direct `quote/WOKB` V3 pool (1-hop) or a 2-hop route `quote` → intermediate → WOKB, where the intermediate is a stablecoin such as USDC or USDG. `FeeRouter` does not discover routes automatically. The deployment script configures 25 routes and then calls the one-shot `FeeRouter.lockQuoteConversionRoutes()` (verified by `quoteRoutesLocked() == true`), permanently locking the pools (`poolFee`, `intermediate`, `secondPoolFee`) of every configured route; wGOOGLx, wMSTRx, and wCRCLx have no liquid route as of Dec 29, 2026 and stay unconfigured. Adding a route for any unconfigured or future quote after deployment requires `proposeQuoteConversionRoute(...)`, a public 48-hour delay (`QUOTE_ROUTE_DELAY`), and `executeQuoteConversionRoute(address)` (and any 2-hop intermediate must already have a configured 1-hop route using its own `poolFee`).
5. **Known decimals.** Decimals are stored in `quoteConfig` and used for preset sizing.

## Currently configured quotes

The live V1.4 factory is configured with **29** quotes: OKB (WOKB), xBTC, xETH, xSOL, USDC, USDG, USDT0, and 22 wrapped tokenized equities. The machine-readable list is [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json). Details are in [`QUOTES.md`](./QUOTES.md).

WOKB is enabled in the factory constructor with presets `32`, `100`, and `200` OKB.
