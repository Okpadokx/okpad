# @okpad/sdk

TypeScript SDK for **OKPad** — the direct-to-Uniswap V3 token launchpad on **X Layer Mainnet (Chain 196)**. It targets the live V1.5 contracts on X Layer Mainnet (`196`), whose `DirectLaunchFactory` is at `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529`.

> **Not published on npm:** Build `@okpad/sdk` from source in this repository (`cd sdk && npm ci && npm run build`).

## Features

- Verified X Layer Mainnet (`196`) contract addresses (`DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, Uniswap V3 core)
- Registry of all 29 live-verified quote assets (OKB, 3 stablecoins, xBTC, xETH, xSOL, and 22 Backed xStocks) with starting market-cap presets and routing hops
- Typed `as const` ABIs matching the compiled Solidity contracts
- Pure math & validation helpers: exact 70/10/20 fee split (`splitProtocolFee`), optional tax calculator (`<= 500 bps`), Uniswap V3 `sqrtPriceX96` ↔ price/market-cap converters, and on-chain launch parameter bounds validator
- Calldata builders and read client helpers powered by `viem`

## Quick Start

```ts
import {
  XLAYER_MAINNET_ADDRESSES,
  QUOTE_ASSETS,
  splitProtocolFee,
  encodeLaunchQuotedCall,
  getProtocolSnapshot,
} from "@okpad/sdk";

// 1. Read live protocol state from X Layer Mainnet (196)
const snapshot = await getProtocolSnapshot();
console.log("Tokens launched:", snapshot.tokenCount);

// 2. Preview exact 70/10/20 fee split (matches FeeRouter.previewSplit)
const split = splitProtocolFee(1_000_000_000_000_000_000n);
console.log(split);

// 3. Build launchQuoted calldata (0.01 OKB launch fee + 0.005 OKB initial buy)
const tx = encodeLaunchQuotedCall({
  name: "My Token",
  symbol: "MTK",
  metadataURI: "ipfs://...",
  preset: 0,
  salt: "0x" + "01".repeat(32),
  quote: XLAYER_MAINNET_ADDRESSES.WOKB,
  extraTaxBps: 100,
  initialOkbBuyWei: 5_000_000_000_000_000n,
});
```

## Development & Tests

```bash
cd sdk
npm ci
npm run typecheck
npm test
```

## Modules

| File | Role |
| --- | --- |
| `src/addresses.ts` | X Layer Mainnet `196` addresses, deploy block `79809137`, explorer links |
| `src/abis.ts` | Typed ABIs for the deployed V1.5 contracts |
| `src/quotes.ts` | The 29 configured quote assets and tax presets |
| `src/math.ts` | 70/10/20 split, extra-tax math, `sqrtPriceX96` conversion, WOKB preset ticks |
| `src/types.ts` | Shared public types re-exported by the package |
| `src/client.ts` | viem client, calldata builders, and `getProtocolSnapshot` |
| `src/dividends.ts` | Holder dividend pool prediction, reads, and unsigned transaction builders |
| `src/market.ts` | Pool market statistics and trades from GeckoTerminal |
| `src/partner.ts` | Partner configuration validation and launch helpers |
| `src/v2.ts` | V2 Uniswap V4 bindings and offline validation (V2 is source-only and not deployed to Mainnet) |
| `src/vanity.ts` | Launch salt helpers, including `findXbtcSafeLaunchSalt` for xBTC pairs |
| `src/index.ts` | Package entry point |

## Examples

Run these from the `sdk/` directory. The first script is offline; the second makes read-only calls to X Layer Mainnet.

```bash
npm run build
node --experimental-strip-types examples/calculate-fee-split.ts
node --experimental-strip-types examples/read-factory-state.ts
```
