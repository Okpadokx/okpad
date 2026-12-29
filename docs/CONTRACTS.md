# OKPad Smart Contract Architecture (V1.4)

OKPad V1.4 is a direct-to-Uniswap V3 token launchpad deployed on **X Layer Mainnet (Chain ID 196)**. Every launched token mints a fixed supply directly into a single-sided 1% fee-tier Uniswap V3 pool with its LP NFT permanently locked in `LpLocker`.

## Live Mainnet (196) Contracts

| Contract | Address | Bytecode | Explorer |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0xB168b75fb978f0133A414F75a351142eF78Af874` | 24,119 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xB168b75fb978f0133A414F75a351142eF78Af874) |
| `FeeRouter` | `0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8` | 9,369 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8) |
| `LpLocker` | `0x9eBF608FeD22f5C149784Ff2a11a1B62D36fd2Cb` | 13,048 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x9eBF608FeD22f5C149784Ff2a11a1B62D36fd2Cb) |
| `TaxRouter` | `0xb88aE7D084ee1369A5b7ec60d62b9004eF2D5D9E` | 5,036 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xb88aE7D084ee1369A5b7ec60d62b9004eF2D5D9E) |
| `HolderDividendFactory` | `0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca` | 1,489 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca) |
| `HolderDividendPool` (impl) | `0xe36c8Bf16a20f5045173524D5b40Ab2f86549B5E` | 7,989 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xe36c8Bf16a20f5045173524D5b40Ab2f86549B5E) |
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

### 2. `LaunchpadToken.sol` & `LaunchpadTokenDeployer.sol` (V1.5)
- Minimal OpenZeppelin `ERC20` + `ERC20Burnable`.
- Fixed `MAX_SUPPLY = 1_000_000_000 ether` minted once to `DirectLaunchFactory` in the constructor.
- Zero owner, zero mint function, zero pause/blacklist/transfer-tax hooks.
- **V1.5:** `LaunchpadTokenDeployer` is extracted as a dedicated CREATE2 deployer (`setFactory`, `predict`, `deploy`) so `DirectLaunchFactory` stays well below EIP-170. `LaunchpadToken` adds a one-shot `setDividendPool(address)` setter and an `_update` hook that notifies `HolderDividendPool.onTokenTransfer` only when Holder Dividends are enabled (no-op on standard launches).

### 3. `LpLocker.sol`
- Accepts Uniswap V3 LP NFTs strictly from `DirectLaunchFactory`.
- Exposes **no** `withdraw`, `transfer`, `decreaseLiquidity`, or `burn` entrypoints — LP NFTs are permanently non-withdrawable.
- Exposes permissionless `collectFees(uint256 tokenId)` and `collectFeesForToken(address token)`: collects accrued 1% LP fees, swaps token-side fees into the pool's quote asset, and routes proceeds to `FeeRouter`.
- **V1.5:** for tokens with Holder Dividends enabled, `collectFees` and `collectFeesForToken` revert with `OnlyAuthorizedCollector()` unless the caller is the token's `HolderDividendPool` (which calls them from `syncRewards()`). `swapPendingTokenFees` on a dividend token accepts only the pool or the owner.

### 4. `FeeRouter.sol`
- Accepts fees strictly from `LpLocker` and `TaxRouter` (one-shot locked via `wiringLocked = true` and `taxRouterLocked = true`).
- Splits every routed fee into exact `70% / 10% / 20%` buckets (pull-based claims for creator fees; on-contract reserve for buyback & burn).
- **V1.5:** `claimTreasuryFees()` and `claimTreasuryFeesQuote(address quote)` are permissionless. Anyone can trigger them, and the accrued treasury share is always sent to the immutable `platformTreasury`.
- Holds `mainToken` unset (`address(0)`, `mainTokenLocked = false`) until the owner executes the one-shot `setAndLockMainToken(address)` pointing to a factory-launched token.
- **V1.5 automatic buyback:** after `mainToken` is locked, anyone can call `pokeBuyback()` or `convertQuoteToBuyback(address)` guarded by dual-window pool TWAP (30-min + 3-min short anchor), `sqrtPriceLimitX96` partial fills, a minimum-fill check (preventing dust-fill cooldown griefing), and linear 5-day epoch pacing. Bought `mainToken` is transferred to `0x000000000000000000000000000000000000dEaD` (`totalSupply` stays `1,000,000,000`). There is no unguarded executor bypass or withdrawal function; buyback schedule, caller reward (default `0.00005 OKB`, `0.50%` cap), TWAP guard (default `3.00%`), and 1-hop/2-hop quote conversion routes (per-route deviation, `0.50%`–`0.75%` for stable/WOKB) are owner-adjustable within hard on-chain bounds. `setAndLockMainToken` grows oracle cardinality to `600` (10 min at 1s/block) and `growMainPoolOracle(2000)` permissionlessly tops up to full 30-minute coverage. Defaults and behavior are listed in [`FEES_AND_BUYBACK.md`](./FEES_AND_BUYBACK.md).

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
| `FeeRouter.claimTreasuryFees` / `claimTreasuryFeesQuote` | Anyone (V1.5) | Funds can only go to the immutable `platformTreasury` |
| `LaunchpadTokenDeployer.setFactory` | Owner | One-shot (`factoryLocked`) |
| `DirectLaunchFactory.setDividendFactory` | Owner | One-shot (`dividendFactoryLocked`) |
| `HolderDividendFactory.setTaxRouter` | Owner | One-shot; required before any dividend pool can be deployed |
| `HolderDividendPool.setExcludedContract` / `excludeV3Pool` | Nobody | Always revert `ExclusionManagementDisabled()` (V1.5) |
| `FeeRouter.setBuybackSchedule` | Owner (V1.5) | Bounded: cooldown `1m..1d`, pacing `1h..30d`, min/max `0.001..500 OKB` |
| `FeeRouter.setBuybackCallerReward` | Owner (V1.5) | Bounded: flat `<= 0.01 OKB`, share `<= 2%` of executed buy |
| `FeeRouter.setBuybackPriceGuard` | Owner (V1.5) | Bounded: TWAP `5m..2h`, max deviation `1%..10%` |
| `FeeRouter.setQuoteConversionRoute` | Owner (V1.5) | 1-hop (`quote/WOKB`) or 2-hop (`quote -> USDC/USDG/USDT0 -> WOKB`) V3 route, per-route deviation (`0.25%..10%`), and clip bounds (or `0` to disable) |
| Buyback reserve withdrawal / unguarded executor | Nobody | Removed; funds can only flow through TWAP-guarded `pokeBuyback()` / `convertQuoteToBuyback()` |
| `DirectLaunchFactory.setQuote` | Owner | Quote whitelist & starting MC presets |
| `DirectLaunchFactory.setLaunchFeeOKB` | Owner | Launch fee configuration (currently `0.01 OKB`) |
| LP NFT withdrawal | Nobody | Not implemented in bytecode |
| Token minting / freezing | Nobody | Not implemented in `LaunchpadToken` |

## Deployed vs. Undeployed Contracts

| Scope | Contracts | Mainnet 196 Status |
| --- | --- | --- |
| **Live Production (V1.4)** | `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, `HolderDividendFactory`, `HolderDividendPool` (impl) | **Deployed & Sourcify v2 `exact_match`** (byte-for-byte parity with `contracts/src/` at the V1.4 commit `2d3f7ad` verified by `scripts/verify-live-mainnet.mjs`) |
| **Undeployed / Reference Only** | `contracts/src/v2/*` (`OKPadV2Hook`, `OKPadV2Factory`), `contracts/src/ReferralVault.sol` | **Not deployed on Mainnet 196** (tested in Foundry only) |
