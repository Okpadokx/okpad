# Contracts

OKPad V1.5 is the live deployment on X Layer Mainnet (chain ID `196`). All seven core contracts are immutable and have no proxy or upgrade admin.

## Live Addresses (X Layer Mainnet 196)

Generated from [`deployments/xlayer-196.json`](../deployments/xlayer-196.json) (deployment blocks `79,809,137` to `79,809,277`):

<!-- BEGIN:GENERATED_ADDRESSES -->
| Contract | Address | Explorer | Sourcify |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529) | [Verified](https://repo.sourcify.dev/196/0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529) |
| `FeeRouter` | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a) | [Verified](https://repo.sourcify.dev/196/0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a) |
| `LpLocker` | `0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060) | [Verified](https://repo.sourcify.dev/196/0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060) |
| `TaxRouter` | `0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621) | [Verified](https://repo.sourcify.dev/196/0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621) |
| `LaunchpadTokenDeployer` | `0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189) | [Verified](https://repo.sourcify.dev/196/0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189) |
| `HolderDividendFactory` | `0x874383527c3d2a4284F0CeC661631B8ef2452661` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x874383527c3d2a4284F0CeC661631B8ef2452661) | [Verified](https://repo.sourcify.dev/196/0x874383527c3d2a4284F0CeC661631B8ef2452661) |
| `HolderDividendPool (impl)` | `0xFA7d22B5df7Da9250552715D381dcBd3F4710a33` | [OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xFA7d22B5df7Da9250552715D381dcBd3F4710a33) | [Verified](https://repo.sourcify.dev/196/0xFA7d22B5df7Da9250552715D381dcBd3F4710a33) |
<!-- END:GENERATED_ADDRESSES -->

- **Platform Treasury (immutable in `FeeRouter`):** `0x3679a78B588e75877017875Da74ea62ea966239A`
- **Current Owner EOA:** `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` (see [Admin Powers](./admin-powers.md))
- **Main Token (buyback target):** Not set yet (`mainToken == address(0)`, `mainTokenLocked == false`).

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
