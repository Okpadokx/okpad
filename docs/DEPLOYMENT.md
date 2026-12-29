# X Layer Mainnet (196) Deployment Guide (V1.2)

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
| `PLATFORM_TREASURY` | Optional (defaults in script) | Treasury address receiving the 10% protocol fee share |
| `FEE_RECIPIENT_KEY` / `TRADER_KEY` / `TOKEN` | Optional | Used only by live E2E verification scripts |

### Web App (`web/`)
| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_LAUNCHPAD_ADDRESS` | Optional (defaults to V1.2 manifest) | `DirectLaunchFactory` address |
| `NEXT_PUBLIC_FEE_ROUTER_ADDRESS` | Optional | `FeeRouter` address |
| `NEXT_PUBLIC_LP_LOCKER_ADDRESS` | Optional | `LpLocker` address |
| `NEXT_PUBLIC_TAX_ROUTER_ADDRESS` | Optional | `TaxRouter` address |
| `NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS` | Optional | `HolderDividendFactory` address |
| `NEXT_PUBLIC_PLATFORM_TREASURY_ADDRESS` | Optional | Platform treasury address |
| `NEXT_PUBLIC_MAIN_TOKEN_ADDRESS` | Optional | Main platform token (`0x0` while unset) |
| `NEXT_PUBLIC_DEPLOY_BLOCK` | Optional | Indexing start block (`79743789` for V1.2) |
| `NEXT_PUBLIC_XLAYER_RPC_URL` / `NEXT_PUBLIC_MAINNET_RPC_URL` | Optional | Primary X Layer Mainnet `196` RPC override |
| `NEXT_PUBLIC_PRIVY_APP_ID` | Optional | Wallet onboarding provider ID |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Optional | Persistent KV backing for `/api/comments` and `/api/referrals/codes` (falls back to ephemeral in-memory store when unset) |

## 1. Deploy Core V1.2 Contracts & Configure 29 Quotes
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

Then deploy `HolderDividendFactory` (which deploys and locks the `HolderDividendPool` implementation in its constructor) wired to the V1.2 `DirectLaunchFactory` and `FeeRouter`.

## 2. Post-Deploy Verification Checklist
Run the automated manifest parity and on-chain verifiers immediately after broadcast:

```bash
node scripts/check-manifests.mjs
node scripts/verify-live-mainnet.mjs
```

Confirm:
- [ ] All 6 V1.2 contract addresses (`DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, `HolderDividendFactory`, `HolderDividendPool` impl) have non-empty bytecode and **Sourcify exact-match** verification on Chain `196`.
- [ ] `FeeRouter.wiringLocked() == true` and `FeeRouter.taxRouterLocked() == true`.
- [ ] `LpLocker.factory() == DirectLaunchFactory` and `LpLocker.factoryLocked() == true`.
- [ ] `DirectLaunchFactory.allowedQuoteCount() == 29`.
- [ ] `DirectLaunchFactory.launchFeeOKB() == 0.01 OKB`.
- [ ] `FeeRouter.mainToken() == address(0)` and `mainTokenLocked() == false` until the platform token is explicitly launched and locked.
- [ ] Manifests (`deployments/xlayer-196.json`, `deployments/xlayer-196-quotes.json`), SDK (`sdk/src/addresses.ts`), and web config (`web/lib/config.ts`) pass `node scripts/check-manifests.mjs`.
