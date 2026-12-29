# Deployment Runbook: X Layer Mainnet (196) and Testnet (1952)

Reproducible deployment, verification, and post-deployment checks for OKPad. This runbook describes deployments; it does not authorize one. Never commit private keys.

## 1. Live V1.5 Mainnet (196) addresses

These are the V1.5 addresses. V1.4 is superseded; its addresses are in [`V1_4_MAINNET_VERIFICATION.md`](./V1_4_MAINNET_VERIFICATION.md). The directly deployed contracts below returned Sourcify `exact_match` for creation and runtime bytecode, and the `HolderDividendPool` implementation returned an exact runtime match (checked through `https://sourcify.dev/server/v2/contract/196/<address>`).

| # | Contract | Address | Created in block | Creation tx |
| --- | --- | --- | --- | --- |
| 1 | `FeeRouter` | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` | 79809137 | `0x6bfd2b8882cf58f3830e9ded7ffc682d58ec2a93ec3b6d6e51887b5765e6bb23` |
| 2 | `LpLocker` | `0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060` | 79809140 | `0x247e9e74fb3b2dad218c20a62390f2b96529167bb880f3591ce02377ccdff2fb` |
| 3 | `DirectLaunchFactory` | `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529` | 79809145 | `0x4bbc7b206be79c2b4a875901cda370361f96a9e5928f5045537ebe95a9696de3` |
| 4 | `TaxRouter` | `0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621` | 79809150 | `0x7edbcfe8257ee77aa74c2239e75c96414ef265f03d4395c3de5d9cd2f34dce4b` |
| 5 | `HolderDividendFactory` | `0x874383527c3d2a4284F0CeC661631B8ef2452661` | 79809153 | `0xa9da98549bc2ef258b6f4e5cbf558216055889bc1aa2d7e7c815782a540f7cf4` |
| 6 | `HolderDividendPool` implementation | `0xFA7d22B5df7Da9250552715D381dcBd3F4710a33` | 79809153 (created inside the factory constructor) | same as #5 |

Sourcify lookup pages: `https://repo.sourcify.dev/196/<address>`.

Supporting addresses:

| Name | Address |
| --- | --- |
| Deployer / owner | `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` |
| `platformTreasury` | `0x3679a78B588e75877017875Da74ea62ea966239A` |
| WOKB | `0xe538905cf8410324e03A5A23C1c177a474D59b2b` |
| Uniswap V3 Factory | `0x4B2ab38DBF28D31D467aA8993f6c2585981D6804` |
| NonfungiblePositionManager | `0x315e413A11AB0df498eF83873012430ca36638Ae` |
| SwapRouter02 | `0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA` |
| QuoterV2 | `0xD1b797D92d87B688193A2B976eFc8D577D204343` |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` |

Manifests: [`deployments/xlayer-196.json`](../deployments/xlayer-196.json), [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json), [`deployments/xlayer-196-live-tests.json`](../deployments/xlayer-196-live-tests.json) (historical V1). V1.5 test receipts are in [`docs/V1_5_MAINNET_VERIFICATION.md`](./V1_5_MAINNET_VERIFICATION.md). Historical V1.4 test receipts are in [`docs/V1_4_MAINNET_VERIFICATION.md`](./V1_4_MAINNET_VERIFICATION.md).

## 2. Prerequisites

- Foundry (`forge`, `cast`). Contracts compile with solc `0.8.33`, optimizer on, 200 runs, `via_ir = true` (`contracts/foundry.toml`).
- Node.js 20+ for the manifest and live checks.
- Submodules: `git submodule update --init --recursive`.
- For a broadcast only: a deployer funded with OKB, `PRIVATE_KEY`, and `PLATFORM_TREASURY` kept in the shell environment, never in a file that is committed.

## 3. Build and test before deploying

```bash
cd contracts
forge build
forge test --no-match-path "*Fork*" -vv
cd ..
node scripts/check-manifests.mjs
node scripts/check-rpc-health.mjs
```

## 4. Mainnet (196) deployment sequence (historical V1.4 record)

> This section records how V1.4 was deployed. The V1.5 scripts differ; see [section 4a](#4a-v15-mainnet-196-deployment-sequence).

```bash
cd contracts
PRIVATE_KEY=<deployer_key> PLATFORM_TREASURY=<treasury_address> \
  forge script script/DeployMainnet.s.sol \
  --rpc-url https://rpc.xlayer.tech \
  --broadcast
```

`DeployMainnet.s.sol` requires `block.chainid == 196` and performs, in order:

1. Deploy `FeeRouter(owner, platformTreasury, WOKB, SwapRouter02, V3Factory)`.
2. Deploy `LpLocker(owner, NPM, WOKB, SwapRouter02, FeeRouter)`.
3. Deploy `DirectLaunchFactory(owner, FeeRouter, LpLocker, NPM, V3Factory, SwapRouter02, WOKB)`. The constructor allowlists WOKB with presets 32 / 100 / 200 OKB.
4. Deploy `TaxRouter(DirectLaunchFactory, FeeRouter, SwapRouter02, WOKB)`.
5. `LpLocker.setFactory(DirectLaunchFactory)` (one-shot).
6. `FeeRouter.setWiring(DirectLaunchFactory, LpLocker)` (one-shot).
7. `FeeRouter.setTaxRouter(TaxRouter)` (one-shot).
8. `DirectLaunchFactory.setQuote(...)` for the 28 configured non-WOKB quote assets (29 quotes including WOKB).

Holder dividends are deployed separately:

```bash
cd contracts
forge script script/DeployHolderDividends.s.sol --rpc-url https://rpc.xlayer.tech --broadcast
```

`DeployHolderDividends.s.sol` deploys `HolderDividendFactory(FeeRouter, DirectLaunchFactory)`, which creates the `HolderDividendPool` implementation in its constructor. Overrides: `OKPAD_FEE_ROUTER`, `OKPAD_LAUNCH_FACTORY`.

The live deployment followed this order; the transaction list is in `deployments/xlayer-196.json`.

## 4a. V1.5 Mainnet (196) deployment sequence

`DeployMainnet.s.sol` deploys the whole V1.5 set in one broadcast, including `LaunchpadTokenDeployer` and the automatic `HolderDividendFactory`. `PLATFORM_TREASURY` is required and must be `0x3679a78B588e75877017875Da74ea62ea966239A`.

```bash
cd contracts
PRIVATE_KEY=<deployer_key> PLATFORM_TREASURY=0x3679a78B588e75877017875Da74ea62ea966239A \
  forge script script/DeployMainnet.s.sol \
  --rpc-url https://rpc.xlayer.tech \
  --broadcast
```

Order inside the script:

1. Deploy `FeeRouter(owner, platformTreasury, WOKB, SwapRouter02, V3Factory)`.
2. Deploy `LpLocker(owner, NPM, WOKB, SwapRouter02, FeeRouter)`.
3. Deploy `LaunchpadTokenDeployer(owner)`.
4. Deploy `DirectLaunchFactory(owner, FeeRouter, LpLocker, NPM, V3Factory, SwapRouter02, WOKB, LaunchpadTokenDeployer)`.
5. `LaunchpadTokenDeployer.setFactory(DirectLaunchFactory)` (one-shot).
6. Deploy `TaxRouter(DirectLaunchFactory, FeeRouter, SwapRouter02, WOKB)`.
7. Deploy `HolderDividendFactory(owner, FeeRouter, DirectLaunchFactory, LpLocker, SwapRouter02, NPM, V3Factory, WOKB)`.
8. `HolderDividendFactory.setTaxRouter(TaxRouter)` (one-shot).
9. `LpLocker.setFactory(DirectLaunchFactory)` (one-shot).
10. `FeeRouter.setWiring(DirectLaunchFactory, LpLocker)` (one-shot).
11. `FeeRouter.setTaxRouter(TaxRouter)` (one-shot).
12. `DirectLaunchFactory.setDividendFactory(HolderDividendFactory)` (one-shot).
13. `DirectLaunchFactory.setQuote(...)` for the 28 configured non-WOKB quote assets (29 quotes including WOKB).
14. `FeeRouter.setQuoteConversionRoute(...)` for the quote conversion routes, through `_configureQuoteConversionRoutes(feeRouter)`. This configures 25 routes: 3 direct 1-hop routes and 22 two-hop routes. Three quotes without a liquid route are left unconfigured.
15. `FeeRouter.lockQuoteConversionRoutes()` (one-shot). The script then checks `quoteRoutesLocked() == true`.

#### Quote conversion routes configured at deployment

Each call is `setQuoteConversionRoute(quote, poolFee, intermediate, secondPoolFee, maxDeviationBps, minQuoteAmount, maxQuoteAmount)`. All pools use the 500 fee tier. `minQuoteAmount` and `maxQuoteAmount` are in the quote's own units.

| Quote | Route | `maxDeviationBps` | `minQuoteAmount` | `maxQuoteAmount` |
| --- | --- | ---: | ---: | ---: |
| USDC | 1-hop → WOKB | 50 | 5 | 2,500 |
| USDG | 1-hop → WOKB | 50 | 5 | 2,500 |
| USDT0 | 1-hop → WOKB | 75 | 5 | 1,500 |
| xBTC | 2-hop → USDG → WOKB | 100 | 0.0001 | 0.03 |
| xETH | 2-hop → USDG → WOKB | 100 | 0.003 | 1 |
| xSOL | 2-hop → USDG → WOKB | 100 | 0.08 | 25 |
| wNVDAx | 2-hop → USDG → WOKB | 150 | 0.035 | 10 |
| wSPCXx | 2-hop → USDG → WOKB | 150 | 0.03 | 10 |
| wSPYx | 2-hop → USDG → WOKB | 150 | 0.007 | 2 |
| wMETAx | 2-hop → USDG → WOKB | 150 | 0.007 | 2 |
| wMSFTx | 2-hop → USDG → WOKB | 150 | 0.01 | 3 |
| wTCENTx | 2-hop → USDG → WOKB | 150 | 0.1 | 20 |
| wBRK.Bx | 2-hop → USDG → WOKB | 150 | 0.008 | 2 |
| wKOx | 2-hop → USDG → WOKB | 150 | 0.05 | 10 |
| wANTx | 2-hop → USDG → WOKB | 150 | 0.03 | 5 |
| wMCDx | 2-hop → USDG → WOKB | 150 | 0.017 | 3 |
| wMEITx | 2-hop → USDG → WOKB | 150 | 0.5 | 30 |
| wTTWOx | 2-hop → USDG → WOKB | 150 | 0.025 | 2 |
| wBABAx | 2-hop → USDG → WOKB | 150 | 0.06 | 2 |
| wTSLAx | 2-hop → USDC → WOKB | 150 | 0.012 | 4 |
| wAAPLx | 2-hop → USDC → WOKB | 150 | 0.015 | 4 |
| wQQQx | 2-hop → USDC → WOKB | 150 | 0.007 | 2 |
| wPOPMTx | 2-hop → USDC → WOKB | 150 | 0.25 | 80 |
| wXIAOx | 2-hop → USDC → WOKB | 150 | 1.5 | 450 |
| wGMEx | 2-hop → USDC → WOKB | 150 | 0.2 | 60 |

Not configured (no liquid V3 route as of Dec 29, 2026): wGOOGLx, wMSTRx, wCRCLx. Their `pendingBuybackQuote` balances stay on `FeeRouter` until a route is added for them through the 48-hour proposal process described below.

**Route lock.** After configuring the routes, `DeployMainnet.s.sol` calls the one-shot `FeeRouter.lockQuoteConversionRoutes()` and checks `quoteRoutesLocked() == true`. After that lock:

- The pools of a configured route (`poolFee`, `intermediate`, `secondPoolFee`) cannot be changed. Calling `setQuoteConversionRoute` with different pools reverts with `QuoteRouteLocked()`.
- Calling `setQuoteConversionRoute` with `poolFee = 0` on a configured route pauses it (`quoteRoutePaused[quote] = true`) without clearing its pools. Calling it with the same pools updates `maxDeviationBps`, `minQuoteAmount`, and `maxQuoteAmount` within their bounds and resumes the route. The owner can also pause or resume a configured route with `setQuoteRoutePaused(address quote, bool paused)`.
- `convertQuoteToBuyback(quote)` reverts with `QuoteRoutePaused()` if the quote's route is paused, or, on a 2-hop route, if the intermediate token's route is paused.
- A 2-hop route's `intermediate` must be a quote that already has a configured 1-hop route, and `secondPoolFee` must equal that route's `poolFee`; otherwise the call reverts with `InvalidIntermediate()`.
- Adding a route for a quote that has none (including wGOOGLx, wMSTRx, wCRCLx, or a future quote) requires `proposeQuoteConversionRoute(...)`, a public delay of `QUOTE_ROUTE_DELAY` (48 hours), and then `executeQuoteConversionRoute(address quote)`. The owner can cancel a proposal with `cancelQuoteConversionRoute(address quote)`. Executing before the delay ends reverts with `QuoteRouteDelayNotElapsed()`. Once added, the new route's pools are locked the same way.
- Every route requires `maxQuoteAmount >= minQuoteAmount > 0`; `maxQuoteAmount = 0` is rejected with `InvalidParameter()`. `maxDeviationBps` must be from 25 to 1000, and every hop pool must exist (`NoRoute()` otherwise).

Holder dividends are not deployed separately. `DeployHolderDividends.s.sol` exists only for a standalone `HolderDividendFactory` deployment. It requires `PRIVATE_KEY`, `FEE_ROUTER`, `LAUNCH_FACTORY`, `LP_LOCKER`, `SWAP_ROUTER`, `POSITION_MANAGER`, `V3_FACTORY`, and `WOKB`, plus optional `TAX_ROUTER`, and deploys `HolderDividendFactory(owner, feeRouter, launchFactory, lpLocker, swapRouter, positionManager, v3Factory, wokb)`.

V1.5 constructor arguments for Sourcify verification:

| Contract | Constructor arguments |
| --- | --- |
| `FeeRouter` | `owner, platformTreasury, wokb, swapRouter, v3Factory` |
| `LpLocker` | `owner, positionManager, wokb, swapRouter, feeRouter` |
| `LaunchpadTokenDeployer` | `owner` |
| `DirectLaunchFactory` | `owner, feeRouter, lpLocker, positionManager, v3Factory, swapRouter, wokb, tokenDeployer` |
| `TaxRouter` | `factory, feeRouter, swapRouter, wokb` |
| `HolderDividendFactory` | `owner, feeRouter, launchFactory, lpLocker, swapRouter, positionManager, v3Factory, wokb` |
| `HolderDividendPool` implementation | none |

V1.5 post-deployment checks, in addition to section 6:
- `FeeRouter.quoteConversionRoutes(quote)` matches the 25 configured routes above (`poolFee` 500, the listed intermediate, deviation, minimum, and maximum), and returns `poolFee = 0` for wGOOGLx, wMSTRx, and wCRCLx.
- `FeeRouter.quoteRoutesLocked() == true`.

- `LaunchpadTokenDeployer.factory() == DirectLaunchFactory`, `LaunchpadTokenDeployer.factoryLocked() == true`, and `DirectLaunchFactory.tokenDeployer() == LaunchpadTokenDeployer`. Verify `LaunchpadTokenDeployer` on Sourcify.
- `DirectLaunchFactory.dividendFactory() == HolderDividendFactory` and `dividendFactoryLocked() == true`.
- `HolderDividendFactory.taxRouter() == TaxRouter`.
- `FeeRouter.platformTreasury() == 0x3679a78B588e75877017875Da74ea62ea966239A`.

Keeper configuration after the V1.5 deployment:

- The keeper's built-in fallback addresses and start block are the V1.4 deployment (`keeper/src/config.ts`). It reads `deployments/xlayer-196.json` (`KEEPER_DEPLOYMENT_PATH`, default `../deployments/xlayer-196.json`), and the GitHub Actions workflow can override addresses with the repository variables `KEEPER_FACTORY`, `KEEPER_LP_LOCKER`, `KEEPER_FEE_ROUTER`, `KEEPER_DIVIDEND_FACTORY`, `KEEPER_TAX_ROUTER`, `KEEPER_SWAP_ROUTER`, and `KEEPER_START_BLOCK`.
- After V1.5 is deployed, update `deployments/xlayer-196.json` with the V1.5 `DirectLaunchFactory`, `LpLocker`, `FeeRouter`, `HolderDividendFactory`, and deployment block, or set the `KEEPER_*` repository variables to those V1.5 values, including `KEEPER_START_BLOCK` = the V1.5 deployment block.
- Reset or archive the keeper state on the `keeper-state` branch so scans start from the V1.5 deployment block, then run one dry run (`workflow_dispatch` with `dry_run`) and confirm the reported addresses are the V1.5 ones before live runs.

## 5. Sourcify verification

Verify each deployed address against the same compiler settings. Example with Foundry:

```bash
cd contracts
forge verify-contract <address> src/FeeRouter.sol:FeeRouter \
  --chain 196 --verifier sourcify \
  --constructor-args $(cast abi-encode "c(address,address,address,address,address)" <owner> <treasury> <WOKB> <SwapRouter02> <V3Factory>)
```

Constructor arguments per contract (historical V1.4 record; V1.5 arguments are in section 4a):

| Contract | Constructor arguments |
| --- | --- |
| `FeeRouter` | `owner, platformTreasury, wokb, swapRouter, v3Factory` |
| `LpLocker` | `owner, positionManager, wokb, swapRouter, feeRouter` |
| `DirectLaunchFactory` | `owner, feeRouter, lpLocker, positionManager, v3Factory, swapRouter, wokb` |
| `TaxRouter` | `factory, feeRouter, swapRouter, wokb` |
| `HolderDividendFactory` | `feeRouter, launchFactory` |
| `HolderDividendPool` implementation | none |

Check the result:

```bash
curl -s https://sourcify.dev/server/v2/contract/196/<address>
```

Expect `"match": "exact_match"`.

## 6. Post-deployment checks (read-only)

```bash
cd contracts
forge script script/VerifyMainnet196.s.sol --rpc-url https://rpc.xlayer.tech
```

Do **not** add `--broadcast`. The script sends no transactions; it only reads state and reverts if any invariant fails. It checks:

- chain id is `196` and every core address has bytecode;
- `DirectLaunchFactory.feeRouter`, `.lpLocker`, and the `FeeRouter` / `LpLocker` / `TaxRouter` back-pointers;
- `LpLocker.factoryLocked`, `FeeRouter.wiringLocked`, `FeeRouter.taxRouterLocked`;
- `allowedQuoteCount() == 29` and every allowlisted quote is enabled and matches [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json) order;
- `launchFeeOKB() == 0.01 ether`;
- `CREATOR_BPS == 7000`, `TREASURY_BPS == 1000`, `BUYBACK_BPS == 2000`;
- `HolderDividendFactory` implementation, fee router, and launch factory pointers;
- every launched token's LP NFT is owned by `LpLocker`;
- `mainToken` lock state (reported, currently unlocked).

Additional checks:

```bash
node scripts/verify-live-mainnet.mjs
node scripts/check-manifests.mjs
cd contracts && forge script script/InspectFactory.s.sol --rpc-url https://rpc.xlayer.tech
```

Expected live values:

| Check | Expected |
| --- | --- |
| `allowedQuoteCount()` | `29` |
| `launchFeeOKB()` | `10000000000000000` (0.01 OKB) |
| `CREATOR_BPS / TREASURY_BPS / BUYBACK_BPS` | `7000 / 1000 / 2000` |
| `mainToken` | `0x0000000000000000000000000000000000000000` until `setAndLockMainToken` |
| `mainTokenLocked` | `false` until `setAndLockMainToken` |

After deploying to a new environment, update `deployments/`, `sdk/src/addresses.ts`, and `web/lib/config.ts` together so `check-manifests.mjs` passes.

## 7. Testnet (1952)

There is no OKPad deployment on X Layer Testnet (`1952`). `contracts/script/DeployTestnet.s.sol` reverts on purpose with "Uniswap V3 factory, position manager, and SwapRouter02 are live on X Layer Mainnet 196", because the verified Uniswap V3 deployment used by OKPad is on Mainnet.

For local testing, fork Mainnet instead:

```bash
anvil --fork-url https://rpc.xlayer.tech
cd contracts && forge test --match-path "*Fork*" -vv
```

The web app lists Testnet 1952 in its network switcher, but counters stay at zero there because no contracts are deployed.

## 8. V2 (not deployed)

`contracts/script/DeployOKPadV2.s.sol` mines a CREATE2 salt for the V4 hook permission bits, deploys `OKPadV2Hook` through the CREATE2 deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C`, deploys `OKPadV2Factory`, and calls `hook.setFactory`. It references the V4 PoolManager `0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32`. Do not deploy V2 to Mainnet until the limitations listed in [`ARCHITECTURE.md`](./ARCHITECTURE.md#67-known-v2-limitations-on-develop) are fixed.

`ReferralVault` is also in the repository and is not part of the six verified Mainnet addresses.

## 9. Fee collection

`LpLocker.collectFeesForToken(token)` is permissionless for standard tokens. For V1.5 Holder Dividends tokens, `LpLocker` reverts with `OnlyAuthorizedCollector()` unless the caller is the token's dividend pool; anyone can instead call the pool's `syncRewards()`, which collects the fees. `contracts/script/CollectFees.s.sol` simulates the call unless the operator sets `PRIVATE_KEY`.
