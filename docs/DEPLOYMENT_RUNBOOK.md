# Deployment Runbook: X Layer Mainnet (196) and Testnet (1952)

Reproducible deployment, verification, and post-deployment checks for OKPad. This runbook describes deployments; it does not authorize one. Never commit private keys.

## 1. Live V1.2 Mainnet (196) addresses

All six addresses below returned Sourcify `exact_match` for both creation and runtime bytecode (checked through `https://sourcify.dev/server/v2/contract/196/<address>`).

| # | Contract | Address | Created in block | Creation tx |
| --- | --- | --- | --- | --- |
| 1 | `FeeRouter` | `0x14489bc7eD406bb64C21632Fb2A8B0c29C581eF1` | 79733496 | `0x00fb4ef155bcd6728625965466ee60e247f39bd560126a178b475281c0a65318` |
| 2 | `LpLocker` | `0x2b04be3aD0A6Fef5fEa96F23490d693c3D68529c` | 79733499 | `0xa0a3aad30f70e872dd29d7cb69a1b4740eaf62d07cc6d8d3262cdd65e08f7905` |
| 3 | `DirectLaunchFactory` | `0x9f86EE6bFb1A2b2f987e50b1278beD04ABc6571B` | 79743789 | `0xfcf199b28a2c7d80667933a3626f797df4af9b28c1e7d7a5a26e4586f214766f` |
| 4 | `TaxRouter` | `0x67F693f774667ee555c088ED2aa28C46Cb969bA5` | 79733503 | `0x2349f308cb385249eb5a0c0fe839ec4deb5cb21ce4d33a2ef723317af85cb203` |
| 5 | `HolderDividendFactory` | `0x4631D63bd7eF9bfcc6d51d03807f5cC173C53b74` | 79733621 | `0x2f155d98c4827e19ecf91cd6152b5287652a2b2e038b2df92f8640cd527f7b87` |
| 6 | `HolderDividendPool` implementation | `0xD1Cdd33d78a774E97CdcE0a223D343001DD3E558` | 79733621 (created inside the factory constructor) | same as #5 |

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

Manifests: [`deployments/xlayer-196.json`](../deployments/xlayer-196.json), [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json), [`deployments/xlayer-196-live-tests.json`](../deployments/xlayer-196-live-tests.json) (historical V1). V1.2 live test receipts are in [`docs/V1_2_MAINNET_VERIFICATION.md`](./V1_2_MAINNET_VERIFICATION.md).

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

## 4. Mainnet (196) deployment sequence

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

## 5. Sourcify verification

Verify each deployed address against the same compiler settings. Example with Foundry:

```bash
cd contracts
forge verify-contract <address> src/FeeRouter.sol:FeeRouter \
  --chain 196 --verifier sourcify \
  --constructor-args $(cast abi-encode "c(address,address,address,address,address)" <owner> <treasury> <WOKB> <SwapRouter02> <V3Factory>)
```

Constructor arguments per contract:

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

`LpLocker.collectFeesForToken(token)` is permissionless. `contracts/script/CollectFees.s.sol` simulates the call unless the operator sets `PRIVATE_KEY`.
