# OKPad Smart Contract Architecture (V1.1)

OKPad V1.1 is a direct-to-Uniswap V3 token launchpad deployed on **X Layer Mainnet (Chain ID 196)**. Every launched token mints a fixed supply directly into a single-sided 1% fee-tier Uniswap V3 pool with its LP NFT permanently locked in `LpLocker`.

## Live Mainnet (196) Contracts

| Contract | Address | Bytecode | Explorer |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0x6312F9f362d13fc18b1CD38ADECf451175b55b74` | 22,748 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x6312F9f362d13fc18b1CD38ADECf451175b55b74) |
| `FeeRouter` | `0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87` | 9,028 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87) |
| `LpLocker` | `0xA4863CAFbD7B000920481DE217A37bF024D1AD30` | 10,234 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xA4863CAFbD7B000920481DE217A37bF024D1AD30) |
| `TaxRouter` | `0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed` | 5,036 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed) |
| `HolderDividendFactory` | `0x55E83fdbEc49Ed22a901C843b3c66f888568F91b` | 1,489 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x55E83fdbEc49Ed22a901C843b3c66f888568F91b) |
| `HolderDividendPool` (impl) | `0x0d640057570704Df3258E54C72049e12C2CACe59` | 7,989 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x0d640057570704Df3258E54C72049e12C2CACe59) |
| `PlatformTreasury` | `0x3679a78B588e75877017875Da74ea62ea966239A` | EOA / Receiver | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x3679a78B588e75877017875Da74ea62ea966239A) |

## Contract Responsibilities

### 1. `DirectLaunchFactory.sol`
- Deploys `LaunchpadToken` via deterministic `CREATE2` salts (`keccak256(abi.encode(msg.sender, salt, launchNonce))`).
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
