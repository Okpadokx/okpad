<p align="left">
  <img src="web/public/okpad-logo.svg" alt="OKPad" width="48" height="48" />
</p>

# OKPad

Direct-to-Uniswap V3 token launchpad on X Layer Mainnet (chain ID 196).

[![CI](https://github.com/Okpadokx/okpad/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Okpadokx/okpad/actions/workflows/ci.yml)
[![Security](https://github.com/Okpadokx/okpad/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/Okpadokx/okpad/actions/workflows/security.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[App](https://okpad.family) · [Docs](./docs/README.md) · [X](https://x.com/okpadfamily) · [Contracts](./docs/contracts.md) · [Security](./SECURITY.md)

## What OKPad Does

- Deploys fixed-supply ERC-20 tokens (1,000,000,000 tokens, no mint, no pause) directly into a 1% Uniswap V3 pool on X Layer ([LaunchpadToken.sol](./contracts/src/LaunchpadToken.sol)).
- Locks every initial liquidity position NFT permanently in `LpLocker` with no withdrawal path ([LpLocker.sol](./contracts/src/LpLocker.sol)).
- Supports 29 allowlisted quote assets including OKB, stablecoins, bridged crypto, and xStocks ([quotes](./deployments/xlayer-196-quotes.json)).
- Splits trading fees and optional immutable creator tax (0-5% via `TaxRouter`) 70% creator / 10% platform treasury / 20% buyback reserve ([FeeRouter.sol](./contracts/src/FeeRouter.sol)).
- Optionally routes 100% of the 70% creator share to token holders automatically in balance-time rounds with no staking ([HolderDividendPool.sol](./contracts/src/HolderDividendPool.sol)).

## Protocol Flow

```text
launch -> Uniswap V3 1% pool -> locked LP (LpLocker) -> fees -> 70% creator or holders / 10% treasury / 20% buyback
```

## Live Contracts (X Layer Mainnet 196, V1.5)

Generated from [`deployments/xlayer-196.json`](./deployments/xlayer-196.json):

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

## Quick Start

Requires Foundry (`forge`) and Node.js 20+. `@okpad/sdk`, `@okpad/cli`, and `@okpad/mcp` are not published on npm; build them from source.

```bash
git clone --recurse-submodules https://github.com/Okpadokx/okpad.git
cd okpad
cd contracts && forge build && forge test --no-match-path "*Fork*"
cd ../sdk && npm ci && npm run build && npm test
cd .. && node scripts/check-manifests.mjs && node scripts/sync-addresses.mjs --check
```

## Repository Layout

- `contracts/` — Solidity V1.5 contracts, Foundry tests, and deploy scripts.
- `deployments/` — Canonical X Layer Mainnet (196) contract addresses and quote registry.
- `docs/` — Protocol documentation, security models, and superseded version archive.
- `web/` — Next.js web application for [okpad.family](https://okpad.family).
- `sdk/` — TypeScript SDK (`@okpad/sdk`, build from source).
- `cli/` — Read-only developer CLI (`@okpad/cli`, build from source).
- `mcp/` — Model Context Protocol server for AI agents (`@okpad/mcp`, build from source).
- `keeper/` — Dividend round and buyback keeper bot (`@okpad/keeper`).
- `indexer/` — X Layer event indexer (`@okpad/indexer`).
- `scripts/` — Opcode, manifest, address table, link, and security-evidence checks.
- `abis/` — Exported contract ABIs.
- `tokenlists/` — Uniswap-format quote asset token list.
- `examples/` — Integration examples.

## Security

There has been **no independent third-party audit yet**. Read [`SECURITY.md`](./SECURITY.md), [Known Risks](./docs/risks.md), and the [Threat Model](./docs/security/threat-model.md) before interacting with live contracts.

Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/Okpadokx/okpad/security/advisories/new). Do not open public issues for security bugs.

## License

[MIT](./LICENSE)
