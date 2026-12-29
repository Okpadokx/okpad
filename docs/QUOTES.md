# Supported Quote Assets (X Layer Mainnet 196)

`DirectLaunchFactory` (V1.2) is configured with **29 live-verified quote assets** on X Layer Mainnet (`196`): OKB (`WOKB`), xBTC, xETH, xSOL, USDC, USDG, USDT0, and 22 wrapped tokenized equities.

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
| 8 | `wMSTRx` | xStock (MSTR) | 18 | `0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB` | `USDG` (500 → 500) |
| 9 | `wMETAx` | xStock (META) | 18 | `0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56` | `USDG` (500 → 500) |
| 10 | `wGOOGLx` | xStock (GOOGL) | 18 | `0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f` | `USDC` (500 → 500) |
| 11 | `wMSFTx` | xStock (MSFT) | 18 | `0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0` | `USDG` (500 → 500) |
| 12 | `wCRCLx` | xStock (CRCL) | 18 | `0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8` | `USDC` (500 → 500) |
| 13 | `USDG` | Stablecoin | 6 | `0x4ae46a509F6b1D9056937BA4500cb143933D2dc8` | Direct (500 bps pool) |
| 14 | `USDT0` | Stablecoin | 6 | `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` | Direct (500 bps pool) |
| 15 | `xBTC` | Crypto | 8 | `0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f` | `USDG` (500 → 500) |
| 16 | `xETH` | Crypto | 18 | `0xE7B000003A45145decf8a28FC755aD5eC5EA025A` | `USDG` (500 → 500) |
| 17 | `xSOL` | Crypto | 9 | `0x505000008DE8748DBd4422ff4687a4FC9bEba15b` | `USDG` (500 → 500) |
| 18 | `wQQQx` | xStock (QQQ) | 18 | `0x4C1AE29c159838fC1b224636E28E086EB69101f7` | `USDC` (500 → 500) |
| 19 | `wPOPMTx` | xStock (POPMT) | 18 | `0x4Ebf5Fd25B02022AfaD96E2fA25dA54A246FDEd0` | `USDC` (500 → 500) |
| 20 | `wXIAOx` | xStock (XIAO) | 18 | `0x076CF393E701839FC7a5832D2c68AaFA235682AE` | `USDC` (500 → 500) |
| 21 | `wGMEx` | xStock (GME) | 18 | `0x459D3ae62B86cC6125e06260DddFd3AFED24A877` | `USDC` (500 → 500) |
| 22 | `wTCENTx` | xStock (TCENT) | 18 | `0x41333Df9E7639188BBfca5522dC4844398Af9f9E` | `USDG` (500 → 500) |
| 23 | `wBRK.Bx` | xStock (BRK.B) | 18 | `0xC3A8D2e18D33e0800F84cb4ca6529D18fAd225df` | `USDG` (500 → 500) |
| 24 | `wKOx` | xStock (KO) | 18 | `0xE4784B45415AAc58b289f9373314261c788C91e8` | `USDG` (500 → 500) |
| 25 | `wANTx` | xStock (ANT) | 18 | `0xabec6AeAb037b77c09a2a99264F9C81a35B02649` | `USDG` (500 → 500) |
| 26 | `wMCDx` | xStock (MCD) | 18 | `0xc6639026a3a862cd4fcbae3f67cB2D25A2959d37` | `USDG` (500 → 500) |
| 27 | `wMEITx` | xStock (MEIT) | 18 | `0xad1b65C8556957cf23d1B5e9accdc449b415fA97` | `USDG` (500 → 500) |
| 28 | `wTTWOx` | xStock (TTWO) | 18 | `0xC30A91A854cFff001656cEA8F76005009bf62546` | `USDG` (500 → 500) |
| 29 | `wBABAx` | xStock (BABA) | 18 | `0x74dbAec9d7e382F7f761AB4fAd49cE1eBb2bad7b` | `USDG` (500 → 500) |

## Starting Market-Cap Presets
Each quote exposes 3 starting market-cap presets (`0`, `1`, `2`):
- **OKB:** `32 OKB` / `100 OKB` / `200 OKB`
- **USDC:** `3,000 USDC` / `9,375 USDC` / `18,750 USDC`
- **xStocks:** Calibrated to ~$3,000 (preset 0), ~$9,375 (preset 1), and ~$18,750 (preset 2) from live X Layer `196` pool prices at deployment.
