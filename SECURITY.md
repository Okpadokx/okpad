# Security Policy

This document describes the security properties, verified Mainnet `196` scope, and vulnerability disclosure process for OKPad.

## Supported Versions

| Version | Supported |
| --- | --- |
| Latest tagged release and `main` | Yes |
| `develop` (pre-release integration branch) | Yes, fixes land here first |
| Older releases (superseded V1 and V1.1 deployments) | No, please upgrade to the latest release |

Security fixes for the deployed V1.3 contracts on X Layer Mainnet `196` are handled according to what the deployed bytecode allows; deployed contracts are immutable and cannot be upgraded in place.

## In-Scope Live Contracts — X Layer Mainnet (`196`, V1.3)

All 6 deployed V1.3 core contracts are **Sourcify exact-match** verified (creation and runtime bytecode):

| Contract | Address | Sourcify |
| --- | --- | --- |
| `DirectLaunchFactory` | `0x7cB17386c57036759610B8F663fDA51EBECC886c` | [Exact Match](https://repo.sourcify.dev/196/0x7cB17386c57036759610B8F663fDA51EBECC886c) |
| `FeeRouter` | `0x7ab48FE00c22EC392Bdc268Da33293B17F5760D2` | [Exact Match](https://repo.sourcify.dev/196/0x7ab48FE00c22EC392Bdc268Da33293B17F5760D2) |
| `LpLocker` | `0xf45A1ea0bCcc57394E6A4cdACE8277581198C1fA` | [Exact Match](https://repo.sourcify.dev/196/0xf45A1ea0bCcc57394E6A4cdACE8277581198C1fA) |
| `TaxRouter` | `0x822E5dC006fE3069fEAbe2432A6bF14Ec92274E3` | [Exact Match](https://repo.sourcify.dev/196/0x822E5dC006fE3069fEAbe2432A6bF14Ec92274E3) |
| `HolderDividendFactory` | `0x4De88b13117332bb16e4D3517d7B8477088E1fEA` | [Exact Match](https://repo.sourcify.dev/196/0x4De88b13117332bb16e4D3517d7B8477088E1fEA) |
| `HolderDividendPool` (impl) | `0x342532dEF8F793B95d3D7a8602D3D6D1Ad9A60F7` | [Exact Match](https://repo.sourcify.dev/196/0x342532dEF8F793B95d3D7a8602D3D6D1Ad9A60F7) |

Also in scope (source-only, not yet deployed to Mainnet):
- `contracts/src/v2/OKPadV2Hook.sol` and `contracts/src/v2/OKPadV2Factory.sol`
- `sdk/`, `mcp/`, and `web/`

## Core Security Properties

- **Token (`LaunchpadToken`):** Fixed `1,000,000,000` supply (`MAX_SUPPLY`), no mint authority, no pause, and no transfer tax. Freely transferable from block 1.
- **Permanent Liquidity Lock (`LpLocker`):** Every launch LP NFT is minted directly to `LpLocker`, which has no withdrawal, decrease-liquidity, rescue, or NFT transfer path. `factoryLocked == true`.
- **Exact Fee Routing (`FeeRouter`):** Splits fees `70%` creator / `10%` treasury / `20%` buyback & burn with floor-division remainder assigned to the creator so zero wei are lost. Pull-based claims use CEI + `nonReentrant`.
- **Immutable Wiring & Main Token Lock:** `setWiring`, `setTaxRouter`, and `setAndLockMainToken` are owner-only and one-shot. `mainToken` is currently unset (`0x0`, `mainTokenLocked == false`).
- **Capped Immutable Launch Tax (`TaxRouter`):** Optional, set once at launch, immutable afterwards, and hard-capped at `5%` (`500` bps).
- **Binary Holder Dividends (`HolderDividendFactory` / `HolderDividendPool`):** Creators can route 100% of their 70% creator share to token stakers via a deterministic CREATE2 clone. The implementation contract is locked against initialization in its constructor, and `lastStakeBlock` prevents same-block flash-loan unstaking.
- **Web App (`web/`):** Sets CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and restrictive `Permissions-Policy`. The RPC proxy forwards only read-only JSON-RPC methods; transactions are signed strictly in the user's wallet.

## Automated Verification

Reproduced on the V1.3 release branch `fix/v13-contracts` with Foundry / Solc `0.8.33` (full breakdown in [`docs/AUDIT_READINESS_REPORT.md`](./docs/AUDIT_READINESS_REPORT.md)):
- `forge test --no-match-path "*Fork*" --summary`: **229 passed, 0 failed, 0 skipped** across **26** test suites (including 7 stateful invariant suites and 22 stateless fuzz tests at 1,000 runs each). `forge test --summary` including fork suites: **261 passed, 0 failed, 0 skipped** across **35** suites.
- Live X Layer Mainnet `196` fork suites (`*Fork*.t.sol`): **32** fork tests across **9** suites.
- JS/TS workspaces (`@okpad/sdk`, `@okpad/cli`, `@okpad/mcp`, `@okpad/indexer`, `web` unit tests): **235 passed, 1 skipped (optional live CLI RPC), 0 failed**, plus manifest/ABI parity (`node scripts/check-manifests.mjs`).

## Responsible Disclosure

Do **not** open a public GitHub issue for a suspected security vulnerability.

Report security issues privately via:
- **GitHub Security Advisories:** Use the repository's **Security → Advisories → Report a vulnerability** tab on `Okpadokx/okpad`.
- **X (Direct Message):** [@okpadfamily](https://x.com/okpadfamily)

Please include:
1. Affected contract address, file path, or endpoint
2. Clear reproduction steps or a Foundry PoC test
3. Potential impact and any suggested remediation

We acknowledge reports promptly and coordinate fixes and disclosure timelines with researchers.
