# Admin Powers and Governance

This page lists every `onlyOwner` function across the live V1.6 contracts on X Layer Mainnet (`196`), what the owner key cannot do, and how to move ownership to a Safe multisig with a timelock. V1.5 keeps an owner too, for the tokens launched on it. Where V1.5 differs, the table says so.

## Current Ownership State

- **Current Owner EOA:** `0x448311052223c8B090e9f5d0D5E33881f3AE97af`
- **Immutable Platform Treasury:** `0x3679a78B588e75877017875Da74ea62ea966239A` (cannot be changed by the owner)
- **Ownable contracts (V1.5 and V1.6):** `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `LaunchpadTokenDeployer`, `HolderDividendFactory`.
- **Ownerless contracts:** `TaxRouter`, `LaunchpadToken`, `HolderDividendPool`.

## What the Owner Key CAN Do

| Contract | Function | Scope and Limits |
| --- | --- | --- |
| `DirectLaunchFactory` | `setLaunchFeeOKB(uint256)` | Changes the OKB launch fee for future launches. At most `MAX_LAUNCH_FEE_OKB` (1 OKB) in V1.6. V1.5 has no upper bound ([source](../contracts/src/DirectLaunchFactory.sol)). |
| `DirectLaunchFactory` | `setQuote(address, bool, uint8, uint256, uint256, uint256)` ([source](../contracts/src/DirectLaunchFactory.sol)) | Adds, updates, or disables allowlisted quote assets for future launches. Does not affect already-launched tokens. |
| `DirectLaunchFactory` | `setDividendFactory(address)` | One-shot setter; already locked on both versions. |
| `FeeRouter` | `setWiring(address, address)` / `setTaxRouter(address)` | One-shot wiring setters; already locked on both versions. |
| `FeeRouter` | `setAndLockMainToken(address)` | One-shot setter to permanently set and lock the buyback target token. Currently unset on both versions. |
| `FeeRouter` | `setBuybackSchedule(...)` | Adjusts buyback cooldown, pacing window, and min/max clip within fixed on-chain bounds ([source](../contracts/src/FeeRouter.sol)). |
| `FeeRouter` | `setBuybackCallerReward(...)` | Adjusts caller gas reward within fixed on-chain bounds. |
| `FeeRouter` | `setBuybackPriceGuard(...)` | Adjusts TWAP window and max deviation within fixed on-chain bounds. |
| `FeeRouter` | `lockQuoteConversionRoutes()` | One-shot lock; already called during both deployments. |
| `FeeRouter` | `setQuoteRoutePaused(address, bool)` | Pauses or resumes a quote-to-WOKB conversion route. |
| `FeeRouter` | `proposeQuoteConversionRoute` / `executeQuoteConversionRoute` / `cancelQuoteConversionRoute` | Adds a conversion route for a newly allowlisted quote after a 48-hour public timelock ([source](../contracts/src/FeeRouter.sol)). |
| `FeeRouter` | `setQuoteConversionRoute(...)` | Before `lockQuoteConversionRoutes()`, sets or clears routes freely. After the lock (the live state), it can only pause a configured route or update its bounds and resume it. It cannot add a new route ([source](../contracts/src/FeeRouter.sol)). |
| `LpLocker` | `setFactory(address)` | One-shot wiring setter; already locked on both versions. |
| `LpLocker` | `swapPendingTokenFees(address, uint256, uint256)` | Swaps part or all of a token's parked token-side fees. On standard tokens the owner, the creator, or the fee recipient can call it. On dividend tokens the owner, the creator or the token's dividend pool can (on V1.5 not the creator). When the pool TWAP is unavailable, only the owner can swap, using the caller's `minQuoteOut` as the floor ([source](../contracts/src/LpLocker.sol)). |
| `LaunchpadTokenDeployer` | `setFactory(address)` | One-shot wiring setter; already locked on both versions. |
| `HolderDividendFactory` | `setTaxRouter(address)` | One-shot wiring setter; already locked on both versions. |
| `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `LaunchpadTokenDeployer` | `transferOwnership` / `acceptOwnership` / `renounceOwnership` | V1.6: two-step `Ownable2Step`, so the new owner must call `acceptOwnership()`. V1.5: single-step `Ownable`, so the new owner takes control immediately. |
| `HolderDividendFactory` | `transferOwnership` / `acceptOwnership` / `renounceOwnership` | Two-step `Ownable2Step` on both versions ([source](../contracts/src/HolderDividendFactory.sol)). Live `pendingOwner()` is the zero address. |

## What the Owner Key CANNOT Do

Verified in contract source and tests ([threat model](./security/threat-model.md)):

- Withdraw or unlock any Uniswap V3 LP position NFT from `LpLocker`.
- Mint new tokens, pause transfers, or blacklist wallets on any `LaunchpadToken`.
- Change the 70/10/20 fee split or redirect `platformTreasury`.
- Change an already-launched token's `feeRecipient`, `extraTaxBps`, or quote pair.
- Withdraw accumulated `pendingBuybackOKB` or `pendingBuybackQuote` to an arbitrary address.
- Drain claimable creator fees or holder dividend balances.

## Moving Ownership to a Safe Multisig + Timelock

Follow [`scripts/v16/MULTISIG.md`](../scripts/v16/MULTISIG.md). It covers V1.6 (two-step) and V1.5, where four of the five transfers take effect at once and cannot be undone. [`scripts/v16/handover-check.sh`](../scripts/v16/handover-check.sh) checks each stage and sends nothing. To rehearse a direct move to a Safe on a local anvil fork of chain 196, use [`scripts/v16/transfer-ownership-to-safe.mjs`](../scripts/v16/transfer-ownership-to-safe.mjs) and [`scripts/v16/check-ownership-safe.mjs`](../scripts/v16/check-ownership-safe.mjs). Those scripts refuse live RPC hosts.

Target: a Safe with at least 2 of 3 signers, acting through an OpenZeppelin `TimelockController` with a delay of 24 to 48 hours, owning all five contracts of each version. If the owner key may be stolen, use [Incident Response](./incident-response.md#stolen-owner-key) instead.

Verify the current owners on X Layer Mainnet (`196`):

```bash
for RECORD in .contracts .previousV1_5.contracts; do
  for NAME in DirectLaunchFactory FeeRouter LpLocker LaunchpadTokenDeployer HolderDividendFactory; do
    addr=$(jq -r "$RECORD.$NAME" deployments/xlayer-196.json)
    echo "$RECORD $NAME $addr -> $(cast call "$addr" "owner()(address)" --rpc-url https://rpc.xlayer.tech)"
  done
done
```
