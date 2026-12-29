# Security Policy

This document describes the security properties, verified Mainnet `196` scope, and vulnerability disclosure process for OKPad.

## Supported Versions

| Version | Supported |
| --- | --- |
| Latest tagged release (`v1.5.0` / V1.1) and `main` | Yes |
| `develop` (pre-release integration branch) | Yes, fixes land here first |
| Older releases (`v1.0.0` – `v1.4.0`, superseded V1 deployment) | No, please upgrade to V1.1 |

Security fixes for the deployed V1.1 contracts on X Layer Mainnet `196` are handled according to what the deployed bytecode allows; deployed contracts are immutable and cannot be upgraded in place.

## In-Scope Live Contracts — X Layer Mainnet (`196`, V1.1)

All 6 deployed V1.1 core contracts are **Sourcify exact-match** verified (creation and runtime bytecode):

| Contract | Address | Sourcify |
| --- | --- | --- |
| `DirectLaunchFactory` | `0x9f86EE6bFb1A2b2f987e50b1278beD04ABc6571B` | [Exact Match](https://repo.sourcify.dev/196/0x9f86EE6bFb1A2b2f987e50b1278beD04ABc6571B) |
| `FeeRouter` | `0x14489bc7eD406bb64C21632Fb2A8B0c29C581eF1` | [Exact Match](https://repo.sourcify.dev/196/0x14489bc7eD406bb64C21632Fb2A8B0c29C581eF1) |
| `LpLocker` | `0x2b04be3aD0A6Fef5fEa96F23490d693c3D68529c` | [Exact Match](https://repo.sourcify.dev/196/0x2b04be3aD0A6Fef5fEa96F23490d693c3D68529c) |
| `TaxRouter` | `0x67F693f774667ee555c088ED2aa28C46Cb969bA5` | [Exact Match](https://repo.sourcify.dev/196/0x67F693f774667ee555c088ED2aa28C46Cb969bA5) |
| `HolderDividendFactory` | `0x4631D63bd7eF9bfcc6d51d03807f5cC173C53b74` | [Exact Match](https://repo.sourcify.dev/196/0x4631D63bd7eF9bfcc6d51d03807f5cC173C53b74) |
| `HolderDividendPool` (impl) | `0xD1Cdd33d78a774E97CdcE0a223D343001DD3E558` | [Exact Match](https://repo.sourcify.dev/196/0xD1Cdd33d78a774E97CdcE0a223D343001DD3E558) |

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

Reproduced on `develop` at `45cb298` with Foundry / Solc `0.8.33` (full breakdown in [`docs/AUDIT_READINESS_REPORT.md`](./docs/AUDIT_READINESS_REPORT.md)):
- `forge test --no-match-path "*Fork*" --summary`: **212 passed, 0 failed, 0 skipped** across **24** test suites (including 7 stateful invariant suites and 18 stateless fuzz tests at 1,000 runs each). `forge test --summary` including live fork suites: **235 passed, 0 failed, 0 skipped** across **30** suites.
- Live X Layer Mainnet `196` fork suites (`*Fork*.t.sol`): **23** fork tests across **6** suites.
- JS/TS workspaces (`@okpad/sdk`, `@okpad/cli`, `@okpad/mcp`, `@okpad/indexer`, `web` unit tests): **224 passed, 1 skipped (optional live CLI RPC), 0 failed**, plus manifest/ABI parity (`node scripts/check-manifests.mjs`).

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
