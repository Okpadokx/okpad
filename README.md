# OKPad

Direct-to-Uniswap V3 token launchpad on **X Layer Mainnet (Chain ID 196)**.

Every token launches with a fixed `1,000,000,000` supply directly into a single-sided 1% Uniswap V3 pool, permanently locks its LP NFT in `LpLocker`, and routes all trading and optional tax fees through `FeeRouter` on an exact **70% creator / 10% treasury / 20% buyback & burn** split.

- **Live App:** [okpad.family](https://okpad.family)
- **Network:** X Layer Mainnet (`196`) · RPC `https://rpc.xlayer.tech`
- **Explorer:** [OKX X Layer Explorer](https://www.okx.com/web3/explorer/xlayer)

---

## Repository Layout

| Directory / File | Description |
| --- | --- |
| `contracts/` | Solidity V1 contracts (`DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, `LaunchpadToken`), Foundry unit/fuzz/invariant suites, and `.gas-snapshot` |
| `sdk/` | `@okpad/sdk` TypeScript SDK: verified addresses, 15 quote assets, typed ABIs, exact 70/10/20 & `sqrtPriceX96` math helpers, calldata builders, and unit tests |
| `mcp/` | `@okpad/mcp` Agent MCP server: JSON-RPC 2.0 over stdio with 7 tools for live X Layer Mainnet `196` reads and unsigned launch / Holder Dividends transaction building (see [`mcp/README.md`](./mcp/README.md)) |
| `web/` | Next.js 15 frontend ([okpad.family](https://okpad.family)) with Privy auth, multi-quote launch flow, ABI sync check, and Playwright E2E scripts |
| `deployments/` | Machine-readable Mainnet `196` deployment manifest, 15-quote registry, and live 6-token on-chain verification receipts |
| `scripts/` | Offline CI manifest/SDK/web parity checker (`check-manifests.mjs`) and zero-dep live Mainnet `196` RPC verifier (`verify-live-mainnet.mjs`) |
| `docs/` | Protocol specs: [`CONTRACTS.md`](./docs/CONTRACTS.md), [`FEES_AND_BUYBACK.md`](./docs/FEES_AND_BUYBACK.md), [`QUOTES.md`](./docs/QUOTES.md), [`TESTING.md`](./docs/TESTING.md), [`DEPLOYMENT.md`](./docs/DEPLOYMENT.md), [`V2_SPEC.md`](./docs/V2_SPEC.md), [`PARTNER_SDK.md`](./docs/PARTNER_SDK.md) |
| `indexer/` | X Layer Mainnet `196` event schema, indexer config from deploy block `79646597`, and log handlers |
| `abis/` | Full JSON ABIs exported from compiled V1 contracts |


## Repository Tree

```text
.
├── abis/
├── contracts/
│   ├── script/
│   ├── src/
│   └── test/
├── deployments/
├── docs/
├── indexer/
├── mcp/
├── scripts/
├── sdk/
├── web/
├── Makefile
├── CODEOWNERS
└── README.md
```

---

## Live Mainnet (196) Contracts

| Contract | Address |
| --- | --- |
| `DirectLaunchFactory` | [`0x404d34F44eE7774d87b2de1F67553b3B94b756bc`](https://www.okx.com/web3/explorer/xlayer/address/0x404d34F44eE7774d87b2de1F67553b3B94b756bc) |
| `FeeRouter` | [`0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A`](https://www.okx.com/web3/explorer/xlayer/address/0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A) |
| `LpLocker` | [`0xF843eB7764B600ed269A7268eAAf5148449ABa79`](https://www.okx.com/web3/explorer/xlayer/address/0xF843eB7764B600ed269A7268eAAf5148449ABa79) |
| `TaxRouter` | [`0x9916b85f6fcf412290fBc3Fd3262d510727da922`](https://www.okx.com/web3/explorer/xlayer/address/0x9916b85f6fcf412290fBc3Fd3262d510727da922) |
| `PlatformTreasury` | [`0x3679a78B588e75877017875Da74ea62ea966239A`](https://www.okx.com/web3/explorer/xlayer/address/0x3679a78B588e75877017875Da74ea62ea966239A) |

- **Launch Fee:** `0.01 OKB`
- **Pool Fee Tier:** `1%` (`10_000`), single-sided full-supply Uniswap V3 LP locked permanently in `LpLocker`
- **Fee Split:** `70%` creator · `10%` treasury · `20%` buyback & burn
- **Optional Immutable Tax:** `0%–5%` (`0..500` bps) via `TaxRouter`
- **Supported Quotes:** 15 live-verified assets — `OKB`, `USDC`, and 13 Backed xStocks (see [`docs/QUOTES.md`](./docs/QUOTES.md))
- **Main Token:** Unset (`0x0000...0000`, `mainTokenLocked = false`); 20% buyback share accumulates in `FeeRouter.pendingBuybackOKB`

---

## Live Mainnet (196) Verified Test Launches

Six live tokens have been launched and verified end-to-end on X Layer Mainnet `196` across presets (`32 / 100 / 200 OKB`), tax tiers (`0% / 1% / 2% / 3%`), custom fee recipients, buys, sells, LP fee collection, and exact `70/10/20` fee splits (full receipts in [`deployments/xlayer-196.json`](./deployments/xlayer-196.json) and [`deployments/xlayer-196-live-tests.json`](./deployments/xlayer-196-live-tests.json)):

| Symbol | Preset | Extra Tax | Token Address | LP NFT |
| --- | --- | --- | --- | --- |
| `OKTEST` | 32 OKB | 0% | `0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F` | `#97322` (locked) |
| `OKTEST2` | 32 OKB | 0% | `0xfBe8A51CB0E69461F220350CA68895a4B94a1A76` | `#97486` (locked) |
| `OKTAX1` | 32 OKB | 1% | `0xa16212393AA7C060fb468999bafF4f9fF3d8EC78` | `#97487` (locked) |
| `OKTAX2` | 100 OKB | 2% | `0x049F4c038F6F9D813Bfcffa6E63f656318072526` | `#97488` (locked) |
| `OKRECIP` | 32 OKB | 0% (custom recipient) | `0xB751991bdcf4e8244bf24D047Ca280051C83d8b6` | `#97489` (locked) |
| `OKTAX3` | 200 OKB | 3% | `0x28130bD14797Ae344988b454aD489382fB7c0267` | `#97490` (locked) |

---

## Quick Verification

```bash
# 1. Foundry unit, fuzz, and stateful invariant tests (14 tests / 16,384 invariant calls)
cd contracts && forge build && forge test --no-match-path "*Fork*" -vv

# 2. TypeScript SDK typecheck and unit tests
cd sdk && npm ci && npm run typecheck && npm test

# 3. Agent MCP server build and tests
cd mcp && npm install && npm test

# 4. Offline manifest / SDK / web parity check
node scripts/check-manifests.mjs

# 5. Live X Layer Mainnet (196) on-chain RPC check
node scripts/verify-live-mainnet.mjs

# 6. Web ABI sync and production build
cd web && npm ci && node scripts/check-abi.mjs && npm run build
```

---

## Roadmap: Planned (V2)

Everything in this section is **Planned (V2)** and is not deployed in V1. See [`docs/V2_SPEC.md`](./docs/V2_SPEC.md) for the full technical specification.

- Native Uniswap V4 Hook launchpad architecture with in-swap fee accounting
- Optional Creator Buyback & Vest mode (planned 13.5% treasury / 27% buyback & burn split)
- Optional immutable 100% Creator Tax / holder fee-sharing mode
- 3-second anti-snipe dynamic fee decay
- Market-cap milestone fee unlocks and ticker protection

---

## Security & License

- Architecture overview: [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- Vulnerability disclosure: [`SECURITY.md`](./SECURITY.md)
- License: [MIT](./LICENSE)
