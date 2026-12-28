# Supported Quote Assets (X Layer Mainnet 196)

`DirectLaunchFactory` is configured with **15 live-verified quote assets** on X Layer Mainnet (`196`): native OKB (`WOKB`), `USDC`, and 13 Backed xStocks.

The machine-readable registry lives in [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json) and is exported by `@okpad/sdk` (`QUOTE_ASSETS`).

## Quote Asset Table

| # | Symbol | Category | Decimals | Contract Address | Routing Hop (to WOKB) |
| --- | --- | --- | --- | --- | --- |
| 1 | `OKB` (`WOKB`) | Native | 18 | `0xe538905cf8410324e03A5A23C1c177a474D59b2b` | Direct |
| 2 | `USDC` | Stablecoin | 6 | `0xB6CEceAB302E2E4948951eE7843FC24E92933061` | Direct (500 bps pool) |
| 3 | `wNVDAx` | xStock (NVDA) | 18 | `0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5` | `USDG` (500 → 500) |
| 4 | `wTSLAx` | xStock (TSLA) | 18 | `0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171` | `USDC` (500 → 500) |
| 5 | `wSPCXx` | xStock (SPCX) | 18 | `0x8e2eeD8b8B5E13Ea7BF38e50d7821d2C57309072` | `USDG` (500 → 500) |
| 6 | `wAAPLx` | xStock (AAPL) | 18 | `0x943BF64D566c32A2Bcd41AC92FB63C111cC9De8f` | `USDC` (500 → 500) |
| 7 | `wSPYx` | xStock (SPY) | 18 | `0xE7E553Cd128F0011777323A0b44a7b96EA1CB540` | `USDG` (500 → 500) |
| 8 | `wCOINx` | xStock (COIN) | 18 | `0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e` | `USDG` (500 → 500) |
| 9 | `wMSTRx` | xStock (MSTR) | 18 | `0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB` | `USDG` (500 → 500) |
| 10 | `wMETAx` | xStock (META) | 18 | `0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56` | `USDG` (500 → 500) |
| 11 | `wGOOGLx` | xStock (GOOGL) | 18 | `0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f` | `USDC` (500 → 500) |
| 12 | `wAMZNx` | xStock (AMZN) | 18 | `0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90` | `USDG` (500 → 500) |
| 13 | `wMSFTx` | xStock (MSFT) | 18 | `0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0` | `USDG` (500 → 500) |
| 14 | `wHOODx` | xStock (HOOD) | 18 | `0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8` | `USDG` (500 → 3000) |
| 15 | `wCRCLx` | xStock (CRCL) | 18 | `0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8` | `USDC` (500 → 500) |

## Starting Market-Cap Presets
Each quote exposes 3 starting market-cap presets (`0`, `1`, `2`):
- **OKB:** `32 OKB` / `100 OKB` / `200 OKB`
- **USDC:** `3,000 USDC` / `9,375 USDC` / `18,750 USDC`
- **xStocks:** Calibrated to ~$3,000 (preset 0), ~$9,375 (preset 1), and ~$18,750 (preset 2) from live X Layer `196` pool prices at deployment.
