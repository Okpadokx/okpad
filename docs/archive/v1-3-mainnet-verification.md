> **Superseded:** This document records the superseded V1.3 deployment. The live site uses V1.6. V1.5 remains only for tokens already launched on it. Current addresses are in [Contracts](../contracts.md). The V1.5 record is [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md).

> **Historical record:** Superseded by OKPad V1.4 on December 29, 2026 (blocks `79,791,453`–`79,791,529`). V1.4 and V1.5 are also superseded for new launches. The live site uses V1.6. V1.5 remains only for tokens already launched on it. See [V1.4 Mainnet Verification](./v1-4-mainnet-verification.md) for the V1.4 record, [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md) for the V1.5 record, and [Contracts](../contracts.md) for the current addresses.

# OKPad V1.3 Mainnet Verification Report (X Layer 196)

**Date:** December 29, 2026  
**Network:** X Layer Mainnet (Chain ID `196`)  
**Deployer / Owner / Buyback Executor:** `0xf9CA8656f11e9F867363fD42A737C6837244bA1A`  
**Platform Treasury:** `0x3679a78B588e75877017875Da74ea62ea966239A`  
**Deployment Block Range:** `79,784,517` – `79,784,527`  
**Main Token Status:** Unset (`mainTokenLocked = false`)

---

## 1. Verified V1.3 Contract Addresses (All 6 Sourcify `exact_match`)

| Contract | Address | Deploy Block | Deploy Tx | Sourcify (196) |
|---|---|---:|---|---|
| `FeeRouter` | `0x7ab48FE00c22EC392Bdc268Da33293B17F5760D2` | 79,784,517 | `0xfc8df040d92fbf76c879e35920c3b2f8a9e8f749e1d109da49f1bf5661df2969` | `exact_match` |
| `LpLocker` | `0xf45A1ea0bCcc57394E6A4cdACE8277581198C1fA` | 79,784,519 | `0x81b7bb50cbbaa67c4481049ad7ca150f5721df549472ca7d33501f293f879a77` | `exact_match` |
| `DirectLaunchFactory` | `0x7cB17386c57036759610B8F663fDA51EBECC886c` | 79,784,522 | `0x6fe5f41123fe736f89382bab8b1184a8225947afa5ec76bd9f5bdc85dc20a842` | `exact_match` |
| `TaxRouter` | `0x822E5dC006fE3069fEAbe2432A6bF14Ec92274E3` | 79,784,524 | `0x85d69d82811343f8c9ec066c225922d895669ee3f40af150a6ed183e9690a64e` | `exact_match` |
| `HolderDividendFactory` | `0x4De88b13117332bb16e4D3517d7B8477088E1fEA` | 79,784,527 | `0x223c5648894e940508b8092a4ce4263fb0587964b772ae1d8bee893067f248f6` | `exact_match` |
| `HolderDividendPool` (impl) | `0x342532dEF8F793B95d3D7a8602D3D6D1Ad9A60F7` | 79,784,527 | *(deployed internally by `HolderDividendFactory`)* | `exact_match` |

---

## 2. V1.3 Security Fixes Shipped

1. **Executor-only buybacks with explicit validated V3 routes (`FeeRouter`):** Removed automatic pool discovery and permissionless buyback execution. Only `buybackExecutor` (default `owner`, rotatable via `setBuybackExecutor`) can call `executeBuybackAndBurn(amountIn, minTokensOut)` and `executeBuybackAndBurnQuote(quote, amountIn, path, minWokbOut, minTokensOut)` with strict 1–3 hop canonical V3 path validation and nonzero minimums on both legs.
2. **Per-creator CREATE2 nonce & atomic dividend pool attachment (`DirectLaunchFactory`):** Replaced global `launchNonce` with per-creator `creatorNonce[creator]` so concurrent launches by other creators cannot shift a creator's predicted token address. Added one-shot `setDividendFactory` and atomic pool deployment/attachment when `feeRecipient == dividendFactory`.
3. **Adaptive TWAP fee collection & chunked parked-fee recovery (`LpLocker`):** Increased pool observation cardinality to `32`, added `MIN_TWAP_WINDOW = 60`, and queried the actual available oracle window in `[60s, 300s]`. Removed the zero-minimum swap fallback: when TWAP is unavailable, quote fees still route safely while token-side fees park in `pendingTokenFees`, unauthorized callers with `minQuoteOut > 0` revert `TwapUnavailable()`, and authorized collectors (`creator`, `feeRecipient`, `owner`) can swap parked balances in chunks via `swapPendingTokenFees(token, amountIn, minQuoteOut)`.
4. **Arbitrary NFT rejection (`LpLocker.onERC721Received`):** Enforces `operator == address(factory)` and `from == address(0) || from == address(factory)`.

---

## 3. Live Mainnet E2E Smoke Tests (Hidden from Public Feeds)

Both verification tokens remain live on-chain and are hidden from the default Explore and Leaderboard feeds in `web/lib/config.ts`.

### Standard Launch (`V13STD`)
- **Token:** `0x345a50c1178CCc90A9F484f56B153f0651C5B0D0`
- **Uniswap V3 Pool:** `0x3559fC86e291266E366Cc342384Fb283cb42bd31` (LP NFT ID `99742`, locked in `LpLocker`)
- **Launch Tx (block 79,785,240):** `0x0e695b80e273e0de479804952f6c3a11166381723f320b88dbc9fbe7573bc963`
- **Fee Collection Tx:** `0xd7d8582513f05a860539dbcb86ce080bfb96a0c13a7d0df2d8bac2127c77907e` (accrued `35,000,000,000,001` wei creator share = exact 70% of 1% fee)

### Atomic Dividend Launch (`V13DIV`)
- **Token:** `0x76E11840bE7d1aFA94e8cf9A11F868402e989CaB`
- **Uniswap V3 Pool:** `0xba5fd1Be37C5c02bECbC783A23282a7Be48560D2` (LP NFT ID `99743`, locked in `LpLocker`)
- **Atomic `HolderDividendPool`:** `0xd24A1E0995Fa6Ab59a045cEdcCbC7A4d7c141Cf6` (matched `predictPool` and deployed/attached atomically in the launch tx)
- **Launch Tx (block 79,785,247):** `0x3ef2aab06e75514a74e6dffaf650f115e95754f6129108e1ca2e1f2ca57ec10d`
- **Staked Balance:** `154,912.300233329098859603 V13DIV`, accrued `35,000,000,000,001` wei OKB creator fees into the dividend pool.

---

## 4. Test & Verification Summary

- **Non-fork Foundry suite:** 229 passed, 0 failed, 0 skipped (including 7 invariant suites and 8 `V1_3SecurityFixes` unit tests).
- **X Layer Mainnet 196 fork suite (block 79,783,361):** 32 passed, 0 failed, 0 skipped across all 9 fork suites (including all 29 quotes × 2 orderings = 58 live V1.3 launches, atomic dividend launch, 40-swap ring-buffer overwrite test, high-impact `swapPendingTokenFees` test, and OKB / USDC / 2-hop xBTC buyback tests).
- **Total deployment + E2E spend:** `0.03068 OKB` (deployment gas `0.000376 OKB`; `0.02 OKB` launch fees routed to platform treasury).
