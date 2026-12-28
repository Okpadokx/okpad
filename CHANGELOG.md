# Changelog

All notable changes to OKPad are recorded here.

## Unreleased

### Fixed

- Added `@solana/kit`, `@solana-program/system`, and `@solana-program/token` as direct dependencies. Privy imports them statically, and clean installs that skip optional packages failed the Next.js production build in CI.

### Added

- Public deployment manifest `deployments/xlayer-196.json`.
- `ARCHITECTURE.md`, `SECURITY.md`, and this changelog.
- README updated with mainnet addresses, the live `OKTEST` proof, quote pairs, test commands and results, and the Planned (V2) roadmap.

## V1 web: Privy and live mainnet contracts

- Privy sign-in with wallet, email, passkey, and X, plus embedded Ethereum wallets.
- Web app wired to the live X Layer Mainnet `196` contracts: `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, and `TaxRouter`.
- Same-origin RPC proxy at `/api/rpc`.
- OKPad logo.

## V1 mainnet deployment (Dec 27, 2026)

- Deployed `FeeRouter`, `LpLocker`, `DirectLaunchFactory`, and `TaxRouter` to X Layer Mainnet `196`.
- Enabled 15 quote assets: OKB, USDC, and 13 Backed xStocks.
- Live `OKTEST` launch, buy, sell, fee collection, and creator fee claim on mainnet.

## V1 initial release

- Direct-to-Uniswap V3 launchpad contracts, Foundry tests, and the Next.js web app.
