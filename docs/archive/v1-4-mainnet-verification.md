> **Superseded:** This document records the superseded V1.4 deployment. The live site uses V1.6. V1.5 remains only for tokens already launched on it. Current addresses are in [Contracts](../contracts.md). The V1.5 record is [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md).

# OKPad V1.4 Mainnet Verification & QA (X Layer Mainnet 196)

> **Historical:** V1.4 is superseded by V1.5, and new launches now use V1.6. The V1.4 contracts are immutable and remain on-chain for tokens launched on them; this report records the verification performed when V1.4 was deployed. The live site uses V1.6. V1.5 remains only for tokens already launched on it. See [Contracts](../contracts.md) for the current addresses and [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md) for the V1.5 record.

- **Network:** X Layer Mainnet (Chain ID `196`) · RPC `https://rpc.xlayer.tech`
- **Deployed:** December 29, 2026 (blocks `79,791,453`–`79,791,529`)
- **Deployer / Owner / Buyback Executor:** `0xf9CA8656f11e9F867363fD42A737C6837244bA1A`
- **Platform Treasury:** `0x3679a78B588e75877017875Da74ea62ea966239A`
- **Supersedes:** OKPad V1.3 (blocks `79,784,517`–`79,784,527`, preserved under `previousV1_3` in `deployments/xlayer-196.json`)

---

## 1. Deployed Contracts (6/6 Sourcify `exact_match`)

| Contract | Address | Block | Sourcify (196) |
| --- | --- | ---: | --- |
| `FeeRouter` | `0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8` | `79791453` | `exact_match` |
| `LpLocker` | `0x9eBF608FeD22f5C149784Ff2a11a1B62D36fd2Cb` | `79791455` | `exact_match` |
| `DirectLaunchFactory` | `0xB168b75fb978f0133A414F75a351142eF78Af874` | `79791458` | `exact_match` |
| `TaxRouter` | `0xb88aE7D084ee1369A5b7ec60d62b9004eF2D5D9E` | `79791461` | `exact_match` |
| `HolderDividendFactory` | `0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca` | `79791463` | `exact_match` |
| `HolderDividendPool` (impl) | `0xe36c8Bf16a20f5045173524D5b40Ab2f86549B5E` | `79791463` | `exact_match` |

- **Allowlisted quote pairs:** 29 (WOKB + 28 deep ERC-20 quotes)
- **Fee split:** `7000` bps creator / `1000` bps treasury / `2000` bps buyback reserve
- **Launch fee:** `0.01 OKB` (`10000000000000000` wei)
- **Max extra tax:** `500` bps (5%)
- **`mainToken`:** `0x0000000000000000000000000000000000000000` (unset; `setAndLockMainToken` has not been called)

---

## 2. What Changed in V1.4

V1.4 is a minimal security hardening release in `LpLocker.sol` (zero ABI changes):

1. **Universal TWAP floor across all fee swap paths:** Both `_collectFees` and `swapPendingTokenFees` compute `_twapMinQuoteOut(token, quote, amountIn)` and enforce `effectiveMinOut = max(minQuoteOut, twapMin)` whenever the Uniswap V3 pool TWAP window (`[60s, 300s]`) is available.
2. **Owner-only no-TWAP recovery:** When TWAP is unavailable (`< 60s` history or uninitialized oracle), only `owner()` may swap token-side fees without a TWAP floor. Creators, fee recipients, and strangers cannot bypass TWAP via `swapPendingTokenFees(token, amt, 1)` or `collectFees(id, 1)`.
3. **Chunked recovery preserved:** Authorized collectors (`owner`, `feeRecipient`, `creator`) can still unwind large parked `pendingTokenFees` balances in tranches via `swapPendingTokenFees` while each tranche respects the 5% TWAP slippage floor.

---

## 3. Live Mainnet E2E Smoke Verification

Executed directly against X Layer Mainnet `196` with `0.015525 OKB` total spend (deploy gas `0.000377 OKB` + launch & fee collection `0.015149 OKB`):

| Check | Result | Receipt / Address |
| --- | --- | --- |
| Standard launch (`V14 Std Smoke` / `V14STD`, `0.015 OKB`) | Passed (block `79,792,123`) | Token `0x43D04e777669482C51401BF3305a585F4839e4a0` · Pool `0xd09DD4B15445e0feCae3b0E912352Db09a499a94` · LP NFT `#99915` · Tx `0x745971529cf2152dae3d2cc2cbf62790a14d047286f720b56c1fc0136c3617ac` |
| Permissionless `LpLocker.collectFees(99915)` | Passed (exact 70/10/20 split) | Tx `0xbbac1daa776681ba7e1d3005efe53081285608bf8b7b4f76acd69c83ff1c5305` · Creator `735,000,000,000,001` wei · Treasury `104,999,999,999,999` wei · Buyback `209,999,999,999,999` wei |
| `mainToken` remains unset | Confirmed | `0x0000000000000000000000000000000000000000` |
| Explore UI hiding | Confirmed | `V14STD` added to `HIDDEN_EXPLORE_TOKENS` (5 total internal verification tokens hidden) |
