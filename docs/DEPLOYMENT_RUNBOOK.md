# Deployment Runbook

Checklist for the live OKPad deployment on **X Layer Mainnet (chain 196)**.

## Addresses

| Contract | Address |
| --- | --- |
| `DirectLaunchFactory` | `0x404d34F44eE7774d87b2de1F67553b3B94b756bc` |
| `FeeRouter` | `0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A` |
| `LpLocker` | `0xF843eB7764B600ed269A7268eAAf5148449ABa79` |
| `TaxRouter` | `0x9916b85f6fcf412290fBc3Fd3262d510727da922` |
| `platformTreasury` | `0x3679a78B588e75877017875Da74ea62ea966239A` |
| WOKB | `0xe538905cf8410324e03A5A23C1c177a474D59b2b` |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` |

`DirectLaunchFactory` was created in block `79646597`. Earlier creates in the same deployment sequence are `FeeRouter` at `79646593` and `LpLocker` at `79646595`. `TaxRouter` was created at `79646599`.

## Verification checklist

1. RPC chain id is `196`. `node scripts/check-rpc-health.mjs` checks `https://rpc.xlayer.tech` and `https://xlayerrpc.okx.com`, including Multicall3 bytecode.
2. `node scripts/check-manifests.mjs` confirms address and quote parity across `deployments/`, `sdk/`, and `web/`.
3. `node scripts/verify-live-mainnet.mjs` checks deployed bytecode, locked wiring, launch fee `0.01 OKB`, quote count, and LP NFT ownership.
4. `cd contracts && forge script script/InspectFactory.s.sol --rpc-url https://rpc.xlayer.tech` prints factory, fee router, locker, and token state without broadcasting.
5. Confirm `mainToken` is unset and `mainTokenLocked` is `false` until `setAndLockMainToken` is called.
6. Confirm `allowedQuoteCount()` matches [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json) (`15` configured quotes).

## Fee collection

`LpLocker.collectFeesForToken(token)` is permissionless. `contracts/script/CollectFees.s.sol` simulates that call unless `PRIVATE_KEY` is set by the operator. Do not commit private keys.

See also [`DEPLOYMENT.md`](./DEPLOYMENT.md).
