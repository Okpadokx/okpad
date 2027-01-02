> **Draft / Not Deployed:** OKPad V2 (Uniswap V4 hooks) is not deployed on X Layer Mainnet. The live site uses V1.6. V1.5 remains only for tokens already launched on it. See [Overview](../overview.md) and [Contracts](../contracts.md).

# OKPad V2 Technical Specification — Planned (V2)

> **Status: Planned (V2).** None of the contracts or mechanics in this document are deployed. V1.4 and V1.5 are superseded for new launches. The live site uses V1.6. V1.5 remains only for tokens already launched on it. Current X Layer Mainnet `196` contracts are documented in [Contracts](../contracts.md).

## Overview

OKPad V2 extends the protocol to a native **Uniswap V4 Hook Launchpad** architecture on X Layer while preserving V1's core guarantees: zero bonding-curve rugs, permanently locked liquidity, immutable per-token parameters, and transparent on-chain fee accounting.

## 1. Planned Uniswap V4 Hook Core
- **Single-Transaction Pool Creation & Hook Binding:** Tokens launch directly into a Uniswap V4 `PoolManager` pool bound to an immutable OKPad Launchpad Hook.
- **Native Fee Accounting Inside Swaps:** Swap fees are captured directly inside `afterSwap` without requiring off-band LP fee harvesting or external tax router wrappers.
- **Base Fee Split (Standard Mode):** Preserves the V1 `70% creator / 10% treasury / 20% buyback & burn` split.

## 2. Planned Creator Modes (Immutable at Launch)
Creators select one of the following immutable configurations at launch time:

1. **Standard 70/10/20 Mode:**
   - 70% creator, 10% protocol treasury, 20% buyback & burn.
2. **Optional Creator Buyback & Vest Mode:**
   - Redirects part of the swap fee stream into an automated creator token buyback-and-vest schedule.
   - Planned protocol allocation when enabled: **13.5% treasury** and **27% buyback & burn**, with the remainder funding creator vesting.
3. **Optional Immutable Creator Tax (100% Creator / Holder Share):**
   - Creators may opt into a capped, immutable swap tax routed 100% to the designated creator recipient or an on-chain holder fee-sharing vault.

## 3. Planned Launch Protection & Milestones
- **3-Second Anti-Snipe Fee Decay:** Launches start with an elevated dynamic hook fee in the opening block that decays linearly over 3 seconds back to the steady-state 1% fee, discouraging block-0 sandwich extraction and routing surplus fees to the pool/protocol.
- **Market-Cap Milestone Fee Unlocks:** Optional creator fee tiers that unlock progressively as a token crosses verifiable on-chain TWAP market-cap milestones.
- **Ticker Protection:** Optional short-window ticker reservation for verified launches to prevent immediate symbol spoofing at launch time.

## 4. Planned SDK & Indexing Upgrades
- Native V4 `PoolKey` and hook-data encoding helpers in `@okpad/sdk`.
- Deterministic event indexer and Multicall3 snapshot layer for sub-second feed and chart reads under high concurrency.
