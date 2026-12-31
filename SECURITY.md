# Security Policy

There has been **no independent third-party audit yet**. All security reviews in this repository are internal engineering reviews and automated tests.

## Supported Versions

| Version | Status |
| --- | --- |
| Live V1.5 deployment (`main` / `develop`) | Supported |
| Superseded V1.0 - V1.4 deployments | Not supported (immutable legacy deployments) |

Deployed contracts on X Layer Mainnet (`196`) are immutable and have no proxy or upgrade admin. Contract fixes require deploying a new version.

## In-Scope Live Contracts (X Layer Mainnet 196, V1.5)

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

- **Platform Treasury (immutable in `FeeRouter`):** `0x3679a78B588e75877017875Da74ea62ea966239A`
- **Holder Dividends (V1.5):** Automatic balance-time rounds tracked on `LaunchpadToken` transfers; there is **no staking**.
- **Buybacks (V1.5):** Permissionless, TWAP-guarded `pokeBuyback()` and `convertQuoteToBuyback(address)` in `FeeRouter` once `mainToken` is locked. There is no `buybackExecutor`.

## Reporting a Vulnerability

Report security issues privately through GitHub:

- **Private disclosure:** [Open a GitHub Security Advisory](https://github.com/Okpadokx/okpad/security/advisories/new)

Do not open a public GitHub issue or post exploit details in public channels.

Include in your report:

1. Affected contract address, file, and function.
2. Step-by-step reproduction (a Foundry test in `contracts/test/` is preferred).
3. Impact assessment (funds at risk, griefing, or accounting drift).

## Supply Chain Checks

- Every address in the shipped code must match [`.github/signed-off-addresses.json`](./.github/signed-off-addresses.json), or CI fails.
- CI builds the commit named in that file and compares it with the bytecode on X Layer, byte for byte.
- GitHub Actions are pinned to commit hashes. npm packages come from the npm registry only, with hashes, and install without running their scripts.
- The job that holds the keeper key can only read this repository. A separate job without the key saves its state.

## Security Documentation

- [Account and Repository Hardening Checklist](./docs/security/github-hardening.md)
- [Threat Model](./docs/security/threat-model.md)
- [Risk-to-Test Map](./docs/security/risk-to-test-map.md)
- [Internal Reviews](./docs/security/internal-reviews.md)
- [Admin Powers](./docs/admin-powers.md)
- [Known Risks](./docs/risks.md)
- [Historical V1.4 Internal Security Report](./docs/SECURITY_AUDIT_REPORT.md)
