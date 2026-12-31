# Contracts

OKPad V1.6 is the live deployment on X Layer Mainnet (chain ID `196`). New tokens launch on it. All seven core contracts are immutable and have no proxy or upgrade admin.

## Live Addresses (X Layer Mainnet 196)

Generated from [`deployments/xlayer-196.json`](../deployments/xlayer-196.json) (deployment blocks `79,879,987` to `79,880,122`):

<!-- BEGIN:GENERATED_ADDRESSES -->
| Contract | Address | Explorer | Sourcify |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe) | [Verified](https://repo.sourcify.dev/196/0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe) |
| `FeeRouter` | `0x8F8C14014d215aD892454F93cfbb925073b1B8cF` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x8F8C14014d215aD892454F93cfbb925073b1B8cF) | [Verified](https://repo.sourcify.dev/196/0x8F8C14014d215aD892454F93cfbb925073b1B8cF) |
| `LpLocker` | `0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64) | [Verified](https://repo.sourcify.dev/196/0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64) |
| `TaxRouter` | `0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D) | [Verified](https://repo.sourcify.dev/196/0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D) |
| `LaunchpadTokenDeployer` | `0x04dC30216042379926887F1B29beFF071c891233` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x04dC30216042379926887F1B29beFF071c891233) | [Verified](https://repo.sourcify.dev/196/0x04dC30216042379926887F1B29beFF071c891233) |
| `HolderDividendFactory` | `0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7) | [Verified](https://repo.sourcify.dev/196/0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7) |
| `HolderDividendPool (impl)` | `0x8d55832CC5499a4dB0733f3637fe1b66B9EEd173` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x8d55832CC5499a4dB0733f3637fe1b66B9EEd173) | [Verified](https://repo.sourcify.dev/196/0x8d55832CC5499a4dB0733f3637fe1b66B9EEd173) |
<!-- END:GENERATED_ADDRESSES -->

- **Platform Treasury (immutable in `FeeRouter`):** `0x3679a78B588e75877017875Da74ea62ea966239A`
- **Current Owner EOA:** `0x448311052223c8B090e9f5d0D5E33881f3AE97af` (see [Admin Powers](./admin-powers.md))
- **Main Token (buyback target):** Not set yet (`mainToken == address(0)`, `mainTokenLocked == false`).

## Burn Map

No owner, no fee and no upgrade. How it works and its limits are in [Burn Map](burn-map.md).

| Contract | Address | Explorer | Source |
| --- | --- | --- | --- |
| `BurnMap` | `0x049b910DB77F70699cD5Ee253db8e0bFF7b31470` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x049b910DB77F70699cD5Ee253db8e0bFF7b31470) | [Verified](https://repo.sourcify.dev/196/0x049b910DB77F70699cD5Ee253db8e0bFF7b31470) |
| `BurnMapCommand` | `0x3FC0cdE5A34159E0bC19F0f085a23B78C6685469` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x3FC0cdE5A34159E0bC19F0f085a23B78C6685469) | [Verified](https://repo.sourcify.dev/196/0x3FC0cdE5A34159E0bC19F0f085a23B78C6685469) |

## Earlier Version: V1.5

Tokens launched on V1.5 stay on these contracts for good. They keep trading, their liquidity stays locked, and their fees and dividends can still be claimed. The site, SDK, CLI, MCP server, indexer and keeper pick the right contracts for each token. The full record is `previousV1_5` in [`deployments/xlayer-196.json`](../deployments/xlayer-196.json) and [V1.5 Mainnet Verification](./v1-5-mainnet-verification.md).

| Contract | Address |
| --- | --- |
| `DirectLaunchFactory` | [`0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529`](https://www.okx.com/web3/explorer/xlayer/address/0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529) |
| `FeeRouter` | [`0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a`](https://www.okx.com/web3/explorer/xlayer/address/0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a) |
| `LpLocker` | [`0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060`](https://www.okx.com/web3/explorer/xlayer/address/0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060) |
| `TaxRouter` | [`0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621`](https://www.okx.com/web3/explorer/xlayer/address/0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621) |
| `LaunchpadTokenDeployer` | [`0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189`](https://www.okx.com/web3/explorer/xlayer/address/0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189) |
| `HolderDividendFactory` | [`0x874383527c3d2a4284F0CeC661631B8ef2452661`](https://www.okx.com/web3/explorer/xlayer/address/0x874383527c3d2a4284F0CeC661631B8ef2452661) |
| `HolderDividendPool` (impl) | [`0xFA7d22B5df7Da9250552715D381dcBd3F4710a33`](https://www.okx.com/web3/explorer/xlayer/address/0xFA7d22B5df7Da9250552715D381dcBd3F4710a33) |

## What Changed in V1.6

- **Two-step ownership everywhere:** a new owner of `DirectLaunchFactory`, `FeeRouter`, `LpLocker` or `LaunchpadTokenDeployer` now has to accept, as `HolderDividendFactory` already required.
- **Launch fee cap:** `setLaunchFeeOKB` cannot go above `MAX_LAUNCH_FEE_OKB` (1 OKB).
- **More price history:** each new pool asks for 300 price observations instead of 32.
- **Partial fee sales:** `LpLocker` sells as much of the token-side fees as fits inside its price limit and keeps the rest for later, instead of all or nothing.
- **Gradual release of parked fees:** a dividend token's share of parked fees reaches holders over 24 hours, not in one round.

## Contract Roles

| Contract | Source | Role |
| --- | --- | --- |
| `DirectLaunchFactory` | [`DirectLaunchFactory.sol`](../contracts/src/DirectLaunchFactory.sol) | Launches tokens, initializes 1% Uniswap V3 pools, mints full-range single-sided LP, locks LP NFTs in `LpLocker`, optionally creates a `HolderDividendPool`. |
| `LaunchpadTokenDeployer` | [`LaunchpadTokenDeployer.sol`](../contracts/src/LaunchpadTokenDeployer.sol) | Deploys `LaunchpadToken` via `CREATE2` under a one-time locked factory address. |
| `LaunchpadToken` | [`LaunchpadToken.sol`](../contracts/src/LaunchpadToken.sol) | Fixed-supply (1B) ERC-20 with no mint, no pause, and an optional post-transfer balance-time hook to `HolderDividendPool`. |
| `LpLocker` | [`LpLocker.sol`](../contracts/src/LpLocker.sol) | Holds locked Uniswap V3 LP NFTs permanently, collects LP fees, swaps token-side fees to quote asset with a 60s TWAP floor, and forwards quote fees to `FeeRouter`. |
| `FeeRouter` | [`FeeRouter.sol`](../contracts/src/FeeRouter.sol) | Splits incoming fees 70% creator / 10% treasury / 20% buyback reserve, holds claimable balances, and runs permissionless TWAP-guarded buyback-and-burn. |
| `TaxRouter` | [`TaxRouter.sol`](../contracts/src/TaxRouter.sol) | Wraps Uniswap V3 swaps for taxed tokens, takes the token's immutable `extraTaxBps` (0-5%), and forwards the tax to `FeeRouter`. |
| `HolderDividendFactory` | [`HolderDividendFactory.sol`](../contracts/src/HolderDividendFactory.sol) | Clones an EIP-1167 `HolderDividendPool` for launches that enable Holder Dividends. |
| `HolderDividendPool` | [`HolderDividendPool.sol`](../contracts/src/HolderDividendPool.sol) | Tracks holder balance-time automatically on token transfers and distributes the 70% creator fee share in rounds. |

## Contracts Not Deployed on Mainnet

- [`ReferralVault.sol`](../contracts/src/ReferralVault.sol): present in the repository for future work; **not deployed** on X Layer Mainnet and receives no share from `FeeRouter`.
- [`contracts/src/v2/`](../contracts/src/v2/): Uniswap V4 hook prototypes; **not deployed** on X Layer Mainnet.

## Compiler and Bytecode Parity

Contracts compile with Solidity `0.8.33`, `evm_version = "cancun"`, optimizer enabled (`200` runs), and `via_ir = true` ([foundry.toml](../contracts/foundry.toml)). An automated check in [`scripts/check-evm-opcodes.mjs`](../scripts/check-evm-opcodes.mjs) verifies that compiled bytecode targets Cancun and contains no later opcodes unsupported on X Layer 196.
