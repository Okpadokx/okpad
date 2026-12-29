# X Layer Mainnet (196) Deployment Guide

> **V1.5:** The V1.5 deployment procedure is in ["V1.5 deployment procedure"](#v15-deployment-procedure) below. Sections 1 and 2 that follow record the historical V1.4 deployment and its scripts as they were at V1.4.

For the full operational runbook (including Sourcify verification and live deployment receipts), see [`docs/DEPLOYMENT_RUNBOOK.md`](./DEPLOYMENT_RUNBOOK.md).

## Prerequisites
- Foundry (`forge`, `cast`) installed (Solc `0.8.33` per `contracts/foundry.toml`)
- Node.js `>= 20`
- Deployer EOA funded with OKB on X Layer Mainnet (`196`)

## Environment Variables

### Smart Contract Scripts (`contracts/script/`)
| Variable | Required | Purpose |
| --- | --- | --- |
| `PRIVATE_KEY` | Yes (broadcast only) | Deployer EOA private key (never commit to git) |
| `PLATFORM_TREASURY` | **Yes** for V1.5 (`DeployMainnet.s.sol` reads it with `vm.envAddress` and requires `0x3679a78B588e75877017875Da74ea62ea966239A`); optional in the historical V1.4 script | Treasury address receiving the 10% protocol fee share |
| `FEE_RECIPIENT_KEY` / `TRADER_KEY` / `TOKEN` | Optional | Used only by live E2E verification scripts |

### Web App (`web/`)
| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_LAUNCHPAD_ADDRESS` | Optional (defaults to the V1.5 manifest) | `DirectLaunchFactory` address |
| `NEXT_PUBLIC_FEE_ROUTER_ADDRESS` | Optional | `FeeRouter` address |
| `NEXT_PUBLIC_LP_LOCKER_ADDRESS` | Optional | `LpLocker` address |
| `NEXT_PUBLIC_TAX_ROUTER_ADDRESS` | Optional | `TaxRouter` address |
| `NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS` | Optional | `HolderDividendFactory` address |
| `NEXT_PUBLIC_PLATFORM_TREASURY_ADDRESS` | Optional | Platform treasury address |
| `NEXT_PUBLIC_MAIN_TOKEN_ADDRESS` | Optional | Main platform token (`0x0` while unset) |
| `NEXT_PUBLIC_DEPLOY_BLOCK` | Optional | Indexing start block (`79809137` for V1.5) |
| `NEXT_PUBLIC_XLAYER_RPC_URL` / `NEXT_PUBLIC_MAINNET_RPC_URL` | Optional | Primary X Layer Mainnet `196` RPC override |
| `NEXT_PUBLIC_PRIVY_APP_ID` | Optional | Wallet onboarding provider ID |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Optional | Persistent KV backing for `/api/comments` and `/api/referrals/codes` (falls back to ephemeral in-memory store when unset) |

## 1. Deploy Core V1.4 Contracts & Configure 29 Quotes (historical V1.4 record)
```bash
cd contracts
PRIVATE_KEY=<deployer_key> \
  forge script script/DeployMainnet.s.sol \
  --rpc-url https://rpc.xlayer.tech \
  --broadcast
```

`DeployMainnet.s.sol` executes atomically:
1. Deploys `FeeRouter`, `LpLocker`, `DirectLaunchFactory`, `TaxRouter`.
2. Calls `LpLocker.setFactory(factory)` (one-shot).
3. Calls `FeeRouter.setWiring(factory, locker)` (one-shot).
4. Calls `FeeRouter.setTaxRouter(taxRouter)` (one-shot).
5. Configures the **28 deep ERC-20 quotes** on `DirectLaunchFactory` alongside native `WOKB` (**29 liquid quote pairs** total; excludes thin xStock pools `wHOODx`, `wCOINx`, `wAMZNx`).

Then deploy `HolderDividendFactory` (which deploys and locks the `HolderDividendPool` implementation in its constructor) wired to the V1.4 `DirectLaunchFactory` and `FeeRouter`.

## 2. Post-Deploy Verification Checklist (historical V1.4 record)
Run the automated manifest parity and on-chain verifiers immediately after broadcast:

```bash
node scripts/check-manifests.mjs
node scripts/verify-live-mainnet.mjs
```

Confirm:
- [ ] All 6 V1.4 contract addresses (`DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, `HolderDividendFactory`, `HolderDividendPool` impl) have non-empty bytecode and **Sourcify exact-match** verification on Chain `196`.
- [ ] `FeeRouter.wiringLocked() == true` and `FeeRouter.taxRouterLocked() == true`.
- [ ] `LpLocker.factory() == DirectLaunchFactory` and `LpLocker.factoryLocked() == true`.
- [ ] `DirectLaunchFactory.allowedQuoteCount() == 29`.
- [ ] `DirectLaunchFactory.launchFeeOKB() == 0.01 OKB`.
- [ ] `FeeRouter.mainToken() == address(0)` and `mainTokenLocked() == false` until the platform token is explicitly launched and locked.
- [ ] Manifests (`deployments/xlayer-196.json`, `deployments/xlayer-196-quotes.json`), SDK (`sdk/src/addresses.ts`), and web config (`web/lib/config.ts`) pass `node scripts/check-manifests.mjs`.

## V1.5 deployment procedure

`contracts/script/DeployMainnet.s.sol` deploys the full V1.5 set, including `LaunchpadTokenDeployer` and the automatic `HolderDividendFactory`. Holder dividends are not deployed in a separate step.

### Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `PRIVATE_KEY` | Yes (broadcast only) | Deployer EOA private key; becomes the owner of the deployed contracts (never commit to git) |
| `PLATFORM_TREASURY` | **Yes** | Must be `0x3679a78B588e75877017875Da74ea62ea966239A`. The script reads it with `vm.envAddress` and reverts if it is missing or different |

### Command

```bash
cd contracts
PRIVATE_KEY=<deployer_key> \
PLATFORM_TREASURY=0x3679a78B588e75877017875Da74ea62ea966239A \
  forge script script/DeployMainnet.s.sol \
  --rpc-url https://rpc.xlayer.tech \
  --broadcast
```

Omit `--broadcast` for a dry run.

### Order inside `DeployMainnet.s.sol`

The script requires `block.chainid == 196` and performs, in order:

1. Deploy `FeeRouter(owner, platformTreasury, WOKB, SwapRouter02, V3Factory)`.
2. Deploy `LpLocker(owner, NPM, WOKB, SwapRouter02, FeeRouter)`.
3. Deploy `LaunchpadTokenDeployer(owner)`.
4. Deploy `DirectLaunchFactory(owner, FeeRouter, LpLocker, NPM, V3Factory, SwapRouter02, WOKB, LaunchpadTokenDeployer)`.
5. `LaunchpadTokenDeployer.setFactory(DirectLaunchFactory)` (one-shot, owner-only).
6. Deploy `TaxRouter(DirectLaunchFactory, FeeRouter, SwapRouter02, WOKB)`.
7. Deploy `HolderDividendFactory(owner, FeeRouter, DirectLaunchFactory, LpLocker, SwapRouter02, NPM, V3Factory, WOKB)`, which creates the `HolderDividendPool` implementation in its constructor.
8. `HolderDividendFactory.setTaxRouter(TaxRouter)` (one-shot; required before any dividend pool can be deployed).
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

After the broadcast, the script checks the wiring listed below and `allowedQuoteCount() == 29`.

### Standalone `HolderDividendFactory` script

`contracts/script/DeployHolderDividends.s.sol` is only for deploying a `HolderDividendFactory` outside `DeployMainnet.s.sol`. It requires `PRIVATE_KEY`, `FEE_ROUTER`, `LAUNCH_FACTORY`, `LP_LOCKER`, `SWAP_ROUTER`, `POSITION_MANAGER`, `V3_FACTORY`, and `WOKB`, and accepts optional `TAX_ROUTER` (when set, it calls `setTaxRouter`). It deploys `HolderDividendFactory(owner, feeRouter, launchFactory, lpLocker, swapRouter, positionManager, v3Factory, wokb)`. It does not wire the factory into `DirectLaunchFactory`.

### V1.5 constructor arguments (for Sourcify verification)

| Contract | Constructor arguments |
| --- | --- |
| `FeeRouter` | `owner, platformTreasury, wokb, swapRouter, v3Factory` |
| `LpLocker` | `owner, positionManager, wokb, swapRouter, feeRouter` |
| `LaunchpadTokenDeployer` | `owner` |
| `DirectLaunchFactory` | `owner, feeRouter, lpLocker, positionManager, v3Factory, swapRouter, wokb, tokenDeployer` |
| `TaxRouter` | `factory, feeRouter, swapRouter, wokb` |
| `HolderDividendFactory` | `owner, feeRouter, launchFactory, lpLocker, swapRouter, positionManager, v3Factory, wokb` |
| `HolderDividendPool` implementation | none |

### V1.5 post-deployment checklist

- [ ] All 7 V1.5 contracts (`FeeRouter`, `LpLocker`, `LaunchpadTokenDeployer`, `DirectLaunchFactory`, `TaxRouter`, `HolderDividendFactory`, `HolderDividendPool` implementation) have bytecode and Sourcify verification on chain `196`.
- [ ] `LaunchpadTokenDeployer.factory() == DirectLaunchFactory`, `LaunchpadTokenDeployer.factoryLocked() == true`, and `DirectLaunchFactory.tokenDeployer() == LaunchpadTokenDeployer`.
- [ ] `DirectLaunchFactory.dividendFactory() == HolderDividendFactory` and `dividendFactoryLocked() == true`.
- [ ] `HolderDividendFactory.taxRouter() == TaxRouter`.
- [ ] `HolderDividendFactory` pointers: `feeRouter`, `launchFactory`, `lpLocker`, `swapRouter`, `positionManager`, `v3Factory`, `wokb`, and `owner`.
- [ ] `FeeRouter.wiringLocked() == true`, `FeeRouter.taxRouterLocked() == true`, `LpLocker.factoryLocked() == true`.
- [ ] `FeeRouter.platformTreasury() == 0x3679a78B588e75877017875Da74ea62ea966239A`.
- [ ] `DirectLaunchFactory.allowedQuoteCount() == 29` and `launchFeeOKB() == 0.01 OKB`.
- [ ] `FeeRouter.quoteConversionRoutes(quote)` matches the 25 configured routes above (`poolFee` 500, the listed intermediate, deviation, minimum, and maximum), and returns `poolFee = 0` for wGOOGLx, wMSTRx, and wCRCLx.
- [ ] `FeeRouter.quoteRoutesLocked() == true`.
- [ ] `FeeRouter.mainToken() == address(0)` and `mainTokenLocked() == false`.
- [ ] Update `deployments/`, `sdk/src/addresses.ts`, and `web/lib/config.ts` together, then run `node scripts/check-manifests.mjs`.
- [ ] Point the keeper at the V1.5 deployment (see [`DEPLOYMENT_RUNBOOK.md`](./DEPLOYMENT_RUNBOOK.md)).
