# Security

This page describes security properties of the deployed OKPad V1 contracts on X Layer Mainnet `196`. It is not an audit report. No third-party audit is claimed.

## Token

- `LaunchpadToken` has a fixed supply of 1,000,000,000 (`MAX_SUPPLY`).
- No mint authority, no pause, and no transfer tax. Tokens are transferable from block 1.
- Covered by `test_TokenFixedSupplyNoAdminSurface`.

## Liquidity lock

- Each launch LP NFT is held by `LpLocker`.
- `LpLocker` has no function to withdraw, decrease, transfer, or rescue a locked position.
- `setFactory` can be called once by the owner and then locks (`factoryLocked`).
- The live `OKTEST` LP NFT `97322` is owned by `LpLocker` `0xF843eB7764B600ed269A7268eAAf5148449ABa79`.
- Covered by `test_Fork_UnauthorizedAndLpExtractionVectors`.

## Fee routing

- Fees are split 70% creator, 10% treasury, 20% buyback and burn. The creator receives the remainder, so rounding leaves no dust unassigned.
- Claims use `nonReentrant`. A reverting or reentrant creator cannot block other recipients or double claim; the balance stays claimable.
- Covered by `test_ExactSeventyTenTwentySplit`, `test_ExactSplitZeroDustFuzz`, `test_ReentrantCreatorCannotDoubleClaim`, `test_RevertingCreatorKeepsClaimableBalance`, `test_FeeIsolationBetweenRecipients`, `test_Fork_MaliciousFeeRecipientCannotBrickOrReenter`, and the invariants `invariant_BalanceCoversOutstandingClaims` and `invariant_TotalFeeConservation`.

## Wiring and admin

- `FeeRouter.setWiring` and `FeeRouter.setTaxRouter` are owner-only and one-shot.
- `FeeRouter.setAndLockMainToken` is owner-only and one-shot. The main token is currently unset.
- The factory owner can change `launchFeeOKB` and add or remove allowed quote assets with `setQuote`. These owner powers do not move locked liquidity or user funds held in pools.
- Covered by `test_UnauthorizedAdminCallsRevert` and `test_MainTokenLockIsOneShot`.

## Launch tax

- Optional, set at launch, and immutable afterwards.
- Hard cap of 5% (500 bps).
- Applies only to swaps routed through `TaxRouter`.
- Covered by `test_Fork_TaxAboveFivePercentReverts` and `test_Fork_TaxIsImmutable`.

## Test coverage

Reproduced locally on Dec 27, 2026 with Foundry 1.10.1:

- Offline unit, fuzz (1000 runs), and invariant (128 runs, 64 depth) tests: 13 passed, 0 failed.
- X Layer mainnet fork tests: 15 passed, 0 failed.

## Web app

- Responses set a Content-Security-Policy, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and a restrictive `Permissions-Policy` (`web/next.config.ts`).
- The RPC proxy only forwards an allowlist of read-only JSON-RPC methods. Transactions are signed in the user's wallet.
- Wallet keys stay with the user or with Privy embedded wallets. The app does not custody funds.

## Reporting

Report security issues through the OKPad X account, [@okpadfamily](https://x.com/okpadfamily).
