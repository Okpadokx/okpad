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

## Live Contracts (X Layer Mainnet 196, V1.6)

Generated from [`deployments/xlayer-196.json`](./deployments/xlayer-196.json):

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

Tokens launched on V1.5 stay on their own [V1.5 contracts](./docs/contracts.md#earlier-version-v15) and keep trading and paying out.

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

- `contracts/` — Solidity V1.6 contracts, Foundry tests, and deploy scripts.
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
