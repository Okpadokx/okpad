# Launchpad-of-Launchpads Partner SDK

`sdk/src/partner.ts` lets partner apps, wallets, bots, and frontends embed OKPad launches under their own brand. Every launch still settles on the live OKPad contracts on **X Layer Mainnet (chain 196)**. The SDK only builds **unsigned** transactions; the partner's wallet signs and sends them.

## Exports

All partner helpers are re-exported from `@okpad/sdk` (`sdk/src/index.ts`):

- `PartnerConfig` — `partnerId`, `displayName`, `defaultQuote`, `allowedQuotes` filter, `partnerTreasury` / `feeRecipient`, `defaultHolderDividends`
- `validatePartnerConfig(config)` — validates a partner config against the 29 verified X Layer quote pairs
- `createPartnerLauncher(config, options?)` — returns a launcher with `listQuotes(category?)` and `buildLaunchPlan(request)`
- `buildPartnerLaunchPlan(config, request, options?)` — builds a full structured launch plan in one call
- `createLiveDividendResolver(client?)` — live `DirectLaunchFactory.predictToken` + `HolderDividendFactory.predictPool` resolver
- `derivePartnerSalt(partnerId, creator, name, symbol)` — deterministic partner-scoped CREATE2 salt
- `previewPartnerFeeSplit(totalFeeWei, holderDividendsEnabled)` — exact 70/10/20 preview with binary dividend routing
- `quoteCategory(quote)` — classifies a quote as `native`, `stable`, `bluechip`, or `xstock`

## Validation rules

- `defaultQuote` and every `allowedQuotes` entry must be one of the 29 verified X Layer Mainnet 196 quote assets. Unknown quotes are rejected.
- `defaultQuote` must be inside `allowedQuotes` when a filter is set, and each launch quote must be enabled for the partner.
- Launch fee is `0.01 OKB` (`10^16` wei). An optional initial OKB buy is added on top for OKB quotes only.
- Optional immutable extra tax is capped at `500` bps (5%).
- Name (1..32 bytes), symbol (1..12 bytes), metadata URI (max 2048 bytes), and preset (`0 | 1 | 2`) follow `DirectLaunchFactory` bounds.
- Partner treasury and fee recipient addresses must be valid and non-zero.

## Fee recipient resolution

| Holder Dividends | `feeRecipient` |
| --- | --- |
| Off | request `feeRecipient` → partner `feeRecipient` → `partnerTreasury` → creator wallet |
| On | `HolderDividendFactory` address (`DirectLaunchFactory.dividendFactory()`); `DirectLaunchFactory` deploys and attaches the token's `HolderDividendPool` in the launch transaction. The predicted pool (`HolderDividendFactory.predictPool(DirectLaunchFactory.predictToken(...))`) is informational only |

Holder Dividends are binary. When enabled, **100% of the 70% creator share** goes to holders, and a `feeRecipient` override is rejected. The 10% treasury and 20% buyback shares never change.

The predicted token depends on the creator's per-creator `creatorNonce(creator)` at execution time (V1.3 replaced the global `launchNonce`; unchanged in V1.4). If the same creator launches again first, the predicted address changes, so partners should rebuild the plan right before signing when dividends are enabled.

## Calldata

- Plain OKB launches with `0` extra tax use `DirectLaunchFactory.launch(name, symbol, metadataURI, feeRecipient, preset, salt, minTokensOut)`.
- Any other quote, or any non-zero extra tax, uses `DirectLaunchFactory.launchQuoted(..., quote, extraTaxBps, quoteBuyAmount)`.

The plan reports which one was used in `method`.

## Example

```ts
import { buildPartnerLaunchPlan } from "@okpad/sdk";

const plan = await buildPartnerLaunchPlan(
  {
    partnerId: "partner-one",
    displayName: "Partner One",
    defaultQuote: "OKB",
    allowedQuotes: ["OKB", "USDC", "USDG"],
    defaultHolderDividends: true,
  },
  {
    name: "Example",
    symbol: "EXMPL",
    creator: "0x1111111111111111111111111111111111111111",
    quote: "USDC",
    preset: 0,
    extraTaxBps: 100,
  },
);

// plan.tx = { to, data, value, chainId: 196, valueHex }
// plan.feeRecipient = predicted HolderDividendPool when Holder Dividends are enabled
// plan.startingMarketCap = preset starting market cap in the quote asset
```

Pass `options.resolver` to supply predictions offline (tests, cached predictions), or `request.predictedDividendPool` to skip live prediction.

## Tests

```bash
cd sdk && npm run typecheck && npm test
```

Partner tests live in `sdk/test/partner.test.mjs`.
