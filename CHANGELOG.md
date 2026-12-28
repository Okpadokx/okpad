# Changelog

All notable changes to OKPad are recorded here.

## Unreleased

### Changed
- **Web visual redesign and Holder Dividends UI:** Rebuilt the `okpad.family` interface with a dark obsidian and electric lime/emerald theme, a geometric OKPad emblem, and upgraded token discovery cards and token terminal. Prices and market caps now render as live USD values with DEX-style subscript-zero formatting instead of scientific notation. Added a GitHub star link to the navbar and footer, a binary "Send 100% of Creator Fees to Token Holders" toggle on Launch, and a Holder Dividends panel (stake, unstake, pending dividends, claim, sync rewards) on token and profile pages wired to the live Mainnet `196` `HolderDividendFactory`. All 32 live quote pairs and the Privy Solana peer dependencies are preserved.

### Added
- **Holder Dividends live on X Layer Mainnet `196`:** Deployed `HolderDividendFactory` at `0x0E5A639F612164c4fA7F4a90400f5Ea50E86a675` (block `79687464`, tx `0xf1b8a6e69761c12a2b44a0376ad978cb7099c01305d534a1298bf827102282c8`), wired to the live `FeeRouter` and `DirectLaunchFactory`. Its `HolderDividendPool` implementation is `0xc8d6936f4779cb422c3AD3Bf2a00bD6A1F75E4dC`. The address is recorded in `deployments/xlayer-196.json`, `sdk/src/addresses.ts`, and `web/lib/config.ts`.
- **HolderDividendVault add-on:** `HolderDividendFactory` and `HolderDividendPool` let a creator route 100% of their 70% creator fee share to token holders as claimable OKB or ERC-20 quote dividends, with a binary toggle and no partial split. Includes the `@okpad/sdk` dividends module and `docs/HOLDER_DIVIDENDS.md`.

### Changed
- **Foundry git submodules:** `contracts/lib/forge-std` (v1.18.0) and `contracts/lib/openzeppelin-contracts` (5.7.0) are now git submodules pinned to the upstream commits matching the previously vendored sources, and CI checks out submodules recursively.

### Added
- **Live X Layer quote pairs expanded from 15 to 32:** Enabled 17 additional quote assets on `DirectLaunchFactory` (`0x404d34F44eE7774d87b2de1F67553b3B94b756bc`): `USDG`, `USDT0`, `xBTC`, `xETH`, `xSOL`, `wQQQx`, `wPOPMTx`, `wXIAOx`, `wGMEx`, `wTCENTx`, `wBRK.Bx`, `wKOx`, `wANTx`, `wMCDx`, `wMEITx`, `wTTWOx`, and `wBABAx`. `allowedQuoteCount()` is 32. The registry, web launch list, and SDK quote list include all 32 pairs and the `setQuote` transaction hashes.


### Added
- **Web speed and traffic readiness:** Multicall3 core reads, cached `/api/snapshot` and `/api/token/[address]` responses, and RPC failover between `https://rpc.xlayer.tech` and `https://xlayerrpc.okx.com`.
- **Protocol interfaces and focused Foundry suites:** `ILpLocker`, `ITaxRouter`, expanded V1 interfaces, `OKPadFeeRouter`, `OKPadTaxRouter`, `OKPadLpLocker`, and `OKPadQuoteRegistry` tests, plus `CollectFees` and `InspectFactory` scripts.
- **SDK modules and indexer:** `sdk/src/types.ts`, WOKB preset range math, SDK examples, focused SDK tests, and `indexer/` artifacts for Mainnet `196` from block `79646597`.
- **Ops scripts and docs:** `scripts/check-rpc-health.mjs`, `scripts/export-abis.mjs`, `abis/`, `docs/FEE_MODEL.md`, `docs/QUOTE_PAIR_CRITERIA.md`, `docs/API_REFERENCE.md`, `docs/DEPLOYMENT_RUNBOOK.md`, `Makefile`, `.editorconfig`, `.nvmrc`, and `CODEOWNERS`.
- **`@okpad/sdk` (`sdk/`):** Standalone TypeScript SDK with X Layer Mainnet `196` addresses, all 15 quote assets, typed ABIs, exact 70/10/20 & `sqrtPriceX96` math helpers, launch parameter validator, calldata encoders, and unit test suite.
- **Stateful Protocol Invariant Fuzzing (`contracts/test/OKPadInvariant.t.sol`):** End-to-end 128-run / 8,192-call invariant suite covering launches, taxed buys/sells, LP fee collection, and claims, plus `contracts/.gas-snapshot`.
- **Mainnet Verification Receipts & Scripts:** `deployments/xlayer-196-live-tests.json` (5 additional live mainnet launches `OKTEST2`, `OKTAX1`, `OKTAX2`, `OKRECIP`, `OKTAX3` with verified 70/10/20 wei splits), `deployments/xlayer-196-quotes.json`, `scripts/check-manifests.mjs`, and `scripts/verify-live-mainnet.mjs`.
- **Technical Documentation & Repo Standards:** `docs/` (`CONTRACTS.md`, `FEES_AND_BUYBACK.md`, `QUOTES.md`, `TESTING.md`, `DEPLOYMENT.md`, `V2_SPEC.md`), `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and GitHub issue/PR templates.
- **4-Job CI Pipeline:** Expanded GitHub Actions CI to run `contracts`, `sdk`, `web`, and `verify` jobs on every push and PR.

### Fixed
- Added `@solana/kit`, `@solana-program/system`, and `@solana-program/token` as direct dependencies so clean installs resolve Privy's static imports during Next.js production builds.

## V1 Mainnet Deployment & Web Launch (Dec 27, 2026)

- Deployed `FeeRouter`, `LpLocker`, `DirectLaunchFactory`, and `TaxRouter` to X Layer Mainnet `196`.
- Configured 15 quote assets: OKB, USDC, and 13 Backed xStocks.
- Verified live mainnet launches (`OKTEST` + 5 preset/tax/recipient test tokens), buys, sells, LP fee collection, and creator claims.
- Shipped Next.js web app at `okpad.family` with Privy auth, live mainnet contracts, and same-origin `/api/rpc` proxy.

## V1 Initial Release

- Direct-to-Uniswap V3 launchpad contracts, Foundry unit & invariant tests, and Next.js web application.
