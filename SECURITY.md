# Security Policy

This document describes the security properties, verified Mainnet `196` scope, and vulnerability disclosure process for OKPad. No external third-party audit is claimed. For full reproducible Foundry fuzz, invariant, coverage, and static-analysis results, see [`docs/SECURITY_AUDIT_REPORT.md`](./docs/SECURITY_AUDIT_REPORT.md) and [`docs/SECURITY_REVIEW.md`](./docs/SECURITY_REVIEW.md).

## Supported Versions

| Version | Supported |
| --- | --- |
| Latest tagged release (`v1.4.0`) and `main` | Yes |
| `develop` (pre-release integration branch) | Yes, fixes land here first |
| Older releases (`v1.0.0` – `v1.3.0`) | No, please upgrade to the latest release |

Security fixes for the deployed V1 contracts on X Layer Mainnet `196` are handled according to what the deployed bytecode allows; deployed contracts cannot be upgraded in place.

## In-Scope Live Contracts — X Layer Mainnet (`196`)

All 6 deployed V1 core contracts are **Sourcify exact-match** verified (creation and runtime bytecode):

| Contract | Address | Sourcify |
| --- | --- | --- |
| `DirectLaunchFactory` | `0x6312F9f362d13fc18b1CD38ADECf451175b55b74` | [Exact Match](https://repo.sourcify.dev/196/0x6312F9f362d13fc18b1CD38ADECf451175b55b74) |
| `FeeRouter` | `0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87` | [Exact Match](https://repo.sourcify.dev/196/0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87) |
| `LpLocker` | `0xA4863CAFbD7B000920481DE217A37bF024D1AD30` | [Exact Match](https://repo.sourcify.dev/196/0xA4863CAFbD7B000920481DE217A37bF024D1AD30) |
| `TaxRouter` | `0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed` | [Exact Match](https://repo.sourcify.dev/196/0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed) |
| `HolderDividendFactory` | `0x55E83fdbEc49Ed22a901C843b3c66f888568F91b` | [Exact Match](https://repo.sourcify.dev/196/0x55E83fdbEc49Ed22a901C843b3c66f888568F91b) |
| `HolderDividendPool` (impl) | `0x0d640057570704Df3258E54C72049e12C2CACe59` | [Exact Match](https://repo.sourcify.dev/196/0x0d640057570704Df3258E54C72049e12C2CACe59) |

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

Reproduced on Dec 28, 2026 with Foundry `1.10.1` / Solc `0.8.33`:
- `forge test --fuzz-runs 2000`: **97 passed, 0 failed, 0 skipped** across 16 suites (including 17 live X Layer Mainnet `196` fork tests, 12,000 stateless fuzz inputs, and 32,768 randomized invariant calls with 0 reverts).
- `forge coverage --ir-minimum --report summary`: 80%–100% line coverage across all core `contracts/src/` files.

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
