# OKPad Smart Contract Architecture (V1.3)

OKPad V1.3 is a direct-to-Uniswap V3 token launchpad deployed on **X Layer Mainnet (Chain ID 196)**. Every launched token mints a fixed supply directly into a single-sided 1% fee-tier Uniswap V3 pool with its LP NFT permanently locked in `LpLocker`.

## Live Mainnet (196) Contracts

| Contract | Address | Bytecode | Explorer |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0x7cB17386c57036759610B8F663fDA51EBECC886c` | 24,119 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x7cB17386c57036759610B8F663fDA51EBECC886c) |
| `FeeRouter` | `0x7ab48FE00c22EC392Bdc268Da33293B17F5760D2` | 9,369 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x7ab48FE00c22EC392Bdc268Da33293B17F5760D2) |
| `LpLocker` | `0xf45A1ea0bCcc57394E6A4cdACE8277581198C1fA` | 12,978 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xf45A1ea0bCcc57394E6A4cdACE8277581198C1fA) |
| `TaxRouter` | `0x822E5dC006fE3069fEAbe2432A6bF14Ec92274E3` | 5,036 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x822E5dC006fE3069fEAbe2432A6bF14Ec92274E3) |
| `HolderDividendFactory` | `0x4De88b13117332bb16e4D3517d7B8477088E1fEA` | 1,489 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x4De88b13117332bb16e4D3517d7B8477088E1fEA) |
| `HolderDividendPool` (impl) | `0x342532dEF8F793B95d3D7a8602D3D6D1Ad9A60F7` | 7,989 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x342532dEF8F793B95d3D7a8602D3D6D1Ad9A60F7) |
| `PlatformTreasury` | `0x3679a78B588e75877017875Da74ea62ea966239A` | EOA / Receiver | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x3679a78B588e75877017875Da74ea62ea966239A) |

## Contract Responsibilities

### 1. `DirectLaunchFactory.sol`
- Deploys `LaunchpadToken` via deterministic `CREATE2` salts (`keccak256(abi.encode(msg.sender, salt, creatorNonce[msg.sender]))`).
- Enforces on-chain parameter bounds:
  - `name`: 1–32 UTF-8 bytes
  - `symbol`: 1–12 UTF-8 bytes
  - `metadataURI`: 0–2,048 UTF-8 bytes
  - `preset`: `0`, `1`, or `2`
  - `extraTaxBps`: `0..500` bps (immutable per token)
  - `quote`: must be enabled in `quoteConfig[quote].allowed`
- Collects the `0.01 OKB` launch fee directly to `platformTreasury`.
- Initializes a 1% (`10_000`) Uniswap V3 pool using single-sided tick math (`LaunchMath.sol`), mints the full-supply LP position, and transfers the LP NFT to `LpLocker`.
- Optionally executes an atomic initial buy in the same transaction.

### 2. `LaunchpadToken.sol`
- Minimal OpenZeppelin `ERC20` + `ERC20Burnable`.
- Fixed `MAX_SUPPLY = 1_000_000_000 ether` minted once to `DirectLaunchFactory` in the constructor.
- Zero owner, zero mint function, zero pause/blacklist/transfer-tax hooks.

### 3. `LpLocker.sol`
- Accepts Uniswap V3 LP NFTs strictly from `DirectLaunchFactory`.
- Exposes **no** `withdraw`, `transfer`, `decreaseLiquidity`, or `burn` entrypoints — LP NFTs are permanently non-withdrawable.
- Exposes permissionless `collectFees(uint256 tokenId)` and `collectFeesForToken(address token)`: collects accrued 1% LP fees, swaps token-side fees into the pool's quote asset, and routes proceeds to `FeeRouter`.

### 4. `FeeRouter.sol`
- Accepts fees strictly from `LpLocker` and `TaxRouter` (one-shot locked via `wiringLocked = true` and `taxRouterLocked = true`).
- Splits every routed fee into exact `70% / 10% / 20%` buckets (pull-based claims for creator and treasury; on-contract reserve for buyback & burn).
- Holds `mainToken` unset (`address(0)`, `mainTokenLocked = false`) until the owner executes the one-shot `setAndLockMainToken(address)` pointing to a factory-launched token.

### 5. `TaxRouter.sol`
- Stateless swap router for tokens launched with an optional immutable `extraTaxBps` (`0..500` bps).
- Deducts `extraTaxBps` on quote-side input (buys) or quote-side output (sells) and routes the tax directly into `FeeRouter` under the same `70/10/20` accounting.

## Immutability & Access Control Matrix

| Surface | Who Can Call | Lock / Cap |
| --- | --- | --- |
| `LpLocker.setFactory` | Owner | One-shot locked on mainnet |
| `FeeRouter.setWiring` | Owner | One-shot locked on mainnet (`wiringLocked = true`) |
| `FeeRouter.setTaxRouter` | Owner | One-shot locked on mainnet (`taxRouterLocked = true`) |
| `FeeRouter.setAndLockMainToken` | Owner | One-shot irreversible lock (currently unset) |
| `DirectLaunchFactory.setQuote` | Owner | Quote whitelist & starting MC presets |
| `DirectLaunchFactory.setLaunchFeeOKB` | Owner | Launch fee configuration (currently `0.01 OKB`) |
| LP NFT withdrawal | Nobody | Not implemented in bytecode |
| Token minting / freezing | Nobody | Not implemented in `LaunchpadToken` |

## Deployed vs. Undeployed Contracts

| Scope | Contracts | Mainnet 196 Status |
| --- | --- | --- |
| **Live Production (V1.3)** | `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, `HolderDividendFactory`, `HolderDividendPool` (impl) | **Deployed & Sourcify v2 `exact_match`** (byte-for-byte parity with `contracts/src/` verified by `scripts/verify-live-mainnet.mjs`) |
| **Undeployed / Reference Only** | `contracts/src/v2/*` (`OKPadV2Hook`, `OKPadV2Factory`), `contracts/src/ReferralVault.sol` | **Not deployed on Mainnet 196** (tested in Foundry only) |
