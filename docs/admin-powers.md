# Admin Powers and Governance

This page lists every `onlyOwner` function across the deployed V1.5 contracts on X Layer Mainnet (`196`), what the owner key cannot do, and how to move ownership to a Safe multisig with a timelock.

## Current Ownership State

- **Current Owner EOA:** `0xf9CA8656f11e9F867363fD42A737C6837244bA1A`
- **Immutable Platform Treasury:** `0x3679a78B588e75877017875Da74ea62ea966239A` (cannot be changed by the owner)
- **Ownable contracts (V1.5):** `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `LaunchpadTokenDeployer`, `HolderDividendFactory`.
- **Ownerless contracts:** `TaxRouter`, `LaunchpadToken`, `HolderDividendPool`.

## What the Owner Key CAN Do

| Contract | Function | Scope and Limits |
| --- | --- | --- |
| `DirectLaunchFactory` | `setLaunchFeeOKB(uint256)` | Changes the OKB launch fee for future launches. No upper bound in V1.5 bytecode ([source](../contracts/src/DirectLaunchFactory.sol)). |
| `DirectLaunchFactory` | `setQuote(address, bool, uint8, uint256, uint256, uint256)` ([source](../contracts/src/DirectLaunchFactory.sol)) | Adds, updates, or disables allowlisted quote assets for future launches. Does not affect already-launched tokens. |
| `DirectLaunchFactory` | `setDividendFactory(address)` | One-shot setter; already locked on live V1.5 mainnet. |
| `FeeRouter` | `setWiring(address, address)` / `setTaxRouter(address)` | One-shot wiring setters; already locked on live V1.5 mainnet. |
| `FeeRouter` | `setAndLockMainToken(address)` | One-shot setter to permanently set and lock the buyback target token. Currently unset on live V1.5 mainnet. |
| `FeeRouter` | `setBuybackSchedule(...)` | Adjusts buyback cooldown, pacing window, and min/max clip within fixed on-chain bounds ([source](../contracts/src/FeeRouter.sol)). |
| `FeeRouter` | `setBuybackCallerReward(...)` | Adjusts caller gas reward within fixed on-chain bounds. |
| `FeeRouter` | `setBuybackPriceGuard(...)` | Adjusts TWAP window and max deviation within fixed on-chain bounds. |
| `FeeRouter` | `lockQuoteConversionRoutes()` | One-shot lock; already called during V1.5 mainnet deployment. |
| `FeeRouter` | `setQuoteRoutePaused(address, bool)` | Pauses or resumes a quote-to-WOKB conversion route. |
| `FeeRouter` | `proposeQuoteConversionRoute` / `executeQuoteConversionRoute` / `cancelQuoteConversionRoute` | Adds a conversion route for a newly allowlisted quote after a 48-hour public timelock ([source](../contracts/src/FeeRouter.sol)). |
| `FeeRouter` | `setQuoteConversionRoute(...)` | Before `lockQuoteConversionRoutes()`, sets or clears routes freely. After the lock (the live state), it can only pause a configured route or update its bounds and resume it. It cannot add a new route ([source](../contracts/src/FeeRouter.sol)). |
| `LpLocker` | `setFactory(address)` | One-shot wiring setter; already locked on live V1.5 mainnet. |
| `LpLocker` | `swapPendingTokenFees(address, uint256, uint256)` | Swaps part or all of a token's parked token-side fees. On standard tokens the owner, the creator, or the fee recipient can call it. On dividend tokens only the owner or the token's dividend pool can. When the pool TWAP is unavailable, only the owner can swap, using the caller's `minQuoteOut` as the floor ([source](../contracts/src/LpLocker.sol)). |
| `LaunchpadTokenDeployer` | `setFactory(address)` | One-shot wiring setter; already locked on live V1.5 mainnet. |
| `HolderDividendFactory` | `setTaxRouter(address)` | One-shot wiring setter; already locked on live V1.5 mainnet. |
| `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `LaunchpadTokenDeployer` | `transferOwnership` / `renounceOwnership` | Single-step `Ownable`: the new owner takes control immediately. |
| `HolderDividendFactory` | `transferOwnership` / `acceptOwnership` / `renounceOwnership` | Two-step `Ownable2Step`: the new owner must call `acceptOwnership()` ([source](../contracts/src/HolderDividendFactory.sol)). Live `pendingOwner()` is the zero address. |

## What the Owner Key CANNOT Do

Verified in contract source and tests ([threat model](./security/threat-model.md)):

- Withdraw or unlock any Uniswap V3 LP position NFT from `LpLocker`.
- Mint new tokens, pause transfers, or blacklist wallets on any `LaunchpadToken`.
- Change the 70/10/20 fee split or redirect `platformTreasury`.
- Change an already-launched token's `feeRecipient`, `extraTaxBps`, or quote pair.
- Withdraw accumulated `pendingBuybackOKB` or `pendingBuybackQuote` to an arbitrary address.
- Drain claimable creator fees or holder dividend balances.

## Moving Ownership to a Safe Multisig + Timelock

Follow [`scripts/v16/MULTISIG.md`](../scripts/v16/MULTISIG.md). It covers V1.6 (two-step) and the live V1.5 contracts, where four of the five transfers take effect at once and cannot be undone. [`scripts/v16/handover-check.sh`](../scripts/v16/handover-check.sh) checks each stage and sends nothing.

Target: a Safe with at least 2 of 3 signers, acting through an OpenZeppelin `TimelockController` with a delay of 24 to 48 hours, owning all five contracts. If the owner key may be stolen, use [Incident Response](./incident-response.md#stolen-owner-key) instead.

Verify the current owners on X Layer Mainnet (`196`):

```bash
for addr in \
  0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529 \
  0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a \
  0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060 \
  0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189 \
  0x874383527c3d2a4284F0CeC661631B8ef2452661; do
  echo -n "$addr -> "
  cast call "$addr" "owner()(address)" --rpc-url https://rpc.xlayer.tech
done
```
