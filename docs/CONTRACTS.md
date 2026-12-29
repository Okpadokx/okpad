# OKPad Smart Contract Architecture (V1.5)

OKPad V1.5 is a direct-to-Uniswap V3 token launchpad deployed on **X Layer Mainnet (Chain ID 196)**. Every launched token mints a fixed supply directly into a single-sided 1% fee-tier Uniswap V3 pool with its LP NFT permanently locked in `LpLocker`.

## Live Mainnet (196) Contracts

| Contract | Address | Bytecode | Explorer |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529` | 24,119 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529) |
| `FeeRouter` | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` | 9,369 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a) |
| `LpLocker` | `0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060` | 13,048 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060) |
| `TaxRouter` | `0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621` | 5,036 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621) |
| `HolderDividendFactory` | `0x874383527c3d2a4284F0CeC661631B8ef2452661` | 1,489 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0x874383527c3d2a4284F0CeC661631B8ef2452661) |
| `HolderDividendPool` (impl) | `0xFA7d22B5df7Da9250552715D381dcBd3F4710a33` | 7,989 bytes | [View on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xFA7d22B5df7Da9250552715D381dcBd3F4710a33) |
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
- **V1.5 / V1.6:** for tokens with Holder Dividends enabled, `collectFees` and `collectFeesForToken` revert with `OnlyAuthorizedCollector()` unless the caller is the token's `HolderDividendPool` (which calls them from `syncRewards()`). In V1.6, `LpLocker` passes a TWAP-derived `sqrtPriceLimitX96` (5% max slippage) so partial fills swap what fits and park any remainder; `swapPendingTokenFees` on a dividend token accepts the pool, the owner, or the token creator (creator always enforces the TWAP floor; no-TWAP recovery remains owner-only); and released parked-fee proceeds notify `HolderDividendPool` to stream linearly over `PARKED_STREAM_DURATION` (24 hours).

### 4. `FeeRouter.sol`
- Accepts fees strictly from `LpLocker` and `TaxRouter` (one-shot locked via `wiringLocked = true` and `taxRouterLocked = true`).
- Splits every routed fee into exact `70% / 10% / 20%` buckets (pull-based claims for creator fees; on-contract reserve for buyback & burn).
- **V1.5:** `claimTreasuryFees()` and `claimTreasuryFeesQuote(address quote)` are permissionless. Anyone can trigger them, and the accrued treasury share is always sent to the immutable `platformTreasury`.
- Holds `mainToken` unset (`address(0)`, `mainTokenLocked = false`) until the owner executes the one-shot `setAndLockMainToken(address)` pointing to a factory-launched token.
- **V1.5 automatic buyback:** after `mainToken` is locked, anyone can call `pokeBuyback()` to buy the main token with a paced clip of `pendingBuybackOKB`, or `convertQuoteToBuyback(address quote)` to convert a paced clip of a quote reserve to OKB. Both are guarded by the pool TWAP and a `sqrtPriceLimitX96` price band. The TWAP guard compares the spot price with an anchor taken from the more conservative of the long TWAP (up to `buybackTwapWindow`) and a 3-minute TWAP, and rejects only unfavorable prices beyond the allowed deviation. Buyback clips are paced linearly from a budget snapshotted per `buybackPacingWindow`. Bought `mainToken` is transferred to `0x000000000000000000000000000000000000dEaD`; buybacks do not reduce `totalSupply`. V1.5 has no buyback executor: `executeBuybackAndBurn`, `executeBuybackAndBurnQuote`, `buybackExecutor`, and `setBuybackExecutor` are removed. The buyback schedule, caller reward, TWAP guard, and quote conversion routes are set by the owner within fixed on-chain bounds. Defaults and behavior are listed in [`FEES_AND_BUYBACK.md`](./FEES_AND_BUYBACK.md).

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
| `FeeRouter.setBuybackSchedule` | Owner (V1.5) | Bounded: cooldown 1 minute to 1 day; pacing window 1 hour to 30 days and at least 10 times the cooldown; `minBuybackOkb` at least 0.001 OKB; `maxBuybackOkb` at most 500 OKB; min at most max |
| `FeeRouter.setBuybackCallerReward` | Owner (V1.5) | Bounded: flat reward at most 0.01 OKB; share at most 2% of the executed buy |
| `FeeRouter.setBuybackPriceGuard` | Owner (V1.5) | Bounded: `buybackMinTwapWindow` at least 5 minutes; `buybackTwapWindow` at most 2 hours and at least the minimum window; max deviation 1% to 10% |
| `FeeRouter.setQuoteConversionRoute` | Owner (V1.5) | `setQuoteConversionRoute(address quote, uint24 poolFee, address intermediate, uint24 secondPoolFee, uint16 maxDeviationBps, uint256 minQuoteAmount, uint256 maxQuoteAmount)`. 1-hop `quote/WOKB` route when `intermediate = 0` (then `secondPoolFee` must be 0), or 2-hop `quote` → `intermediate` → WOKB. `maxQuoteAmount >= minQuoteAmount > 0` is required (`maxQuoteAmount = 0` reverts `InvalidParameter()`). Before the one-shot `lockQuoteConversionRoutes()`, which `DeployMainnet.s.sol` calls after configuring routes, pools can be set or cleared freely, and `poolFee = 0` clears a route. After the lock, a configured route keeps its pools: `poolFee = 0` pauses it without clearing the pools, and matching pools update the bounded deviation and clip amounts and resume it. `maxDeviationBps` must be 0.25% to 10%. Both hop pools must exist, otherwise `NoRoute()`. A 2-hop `intermediate` must be a quote with a configured 1-hop route, and `secondPoolFee` must equal that route's `poolFee` (`InvalidIntermediate()` otherwise) |
| `FeeRouter.lockQuoteConversionRoutes` | Owner (V1.5) | One-shot (`QuoteRoutesAlreadyLocked()` if called again); called at the end of `DeployMainnet.s.sol` |
| `FeeRouter.setQuoteRoutePaused` | Owner (V1.5) | Pauses or resumes a configured route without changing its pools |
| `FeeRouter.proposeQuoteConversionRoute` / `executeQuoteConversionRoute` / `cancelQuoteConversionRoute` | Owner (V1.5) | Adds a route for a quote that has none. Execution is possible only after `QUOTE_ROUTE_DELAY` (48 hours) from the proposal; the proposal is public in `pendingQuoteRoutes(quote)` and can be cancelled before execution |
| Buyback reserve withdrawal / unguarded executor | Nobody | Removed; funds can only flow through TWAP-guarded `pokeBuyback()` / `convertQuoteToBuyback()` |
| `DirectLaunchFactory.setQuote` | Owner | Quote whitelist & starting MC presets |
| `DirectLaunchFactory.setLaunchFeeOKB` | Owner | Launch fee configuration (default `0.01 OKB`, hard-capped at `MAX_LAUNCH_FEE_OKB = 1 OKB` in V1.6) |
| `transferOwnership` / `acceptOwnership` (V1.6) | Owner -> Pending Owner | Two-step `Ownable2Step` on every ownable contract (`DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `LaunchpadTokenDeployer`, `HolderDividendFactory`, `ReferralVault`) |
| LP NFT withdrawal | Nobody | Not implemented in bytecode |
| Token minting / freezing | Nobody | Not implemented in `LaunchpadToken` |

## Deployed vs. Undeployed Contracts

| Scope | Contracts | Mainnet 196 Status |
| --- | --- | --- |
| **Live Production (V1.5)** | `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, `HolderDividendFactory`, `HolderDividendPool` (impl), `LaunchpadTokenDeployer` | **Deployed & Sourcify v2 `exact_match`** (runtime bytecode of the deployed V1.5 contracts matches the V1.5 source `87aaa47`; the `HolderDividendPool` implementation matches on runtime bytecode) |
| **Undeployed / Reference Only** | `contracts/src/v2/*` (`OKPadV2Hook`, `OKPadV2Factory`), `contracts/src/ReferralVault.sol` | **Not deployed on Mainnet 196** (tested in Foundry only) |
