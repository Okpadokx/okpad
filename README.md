# OKPad

OKPad is a direct-to-Uniswap V3 token launchpad on OKX X Layer. Site: [https://okpad.family](https://okpad.family). X: [@okpadfamily](https://x.com/okpadfamily).

Each launch mints a fixed supply of 1,000,000,000 tokens and deposits the full supply as single-sided Uniswap V3 liquidity from block 1. The LP NFT is locked in `LpLocker`. Mainnet chain ID is `196`. The gas token is OKB.

## Architecture

- `DirectLaunchFactory` creates the token, opens or reuses the Uniswap V3 1% pool, and records the launch. The launch fee is `0.01 OKB`.
- `LpLocker` holds the LP NFT permanently. It has no withdraw, decrease, transfer, or rescue path. Anyone can collect pool fees through the locker.
- `FeeRouter` splits collected fees 70% to the creator fee recipient, 10% to the platform treasury, and 20% to buyback and burn. Creator share is the remainder after the 10% and 20% cuts, so no wei is left unassigned.
- `TaxRouter` collects an optional immutable launch tax on OKPad-routed buys and sells. Creators may choose 0%, 1%, 2%, or 3% at launch. The hard cap is 5% (500 bps). The launch token itself stays a standard ERC-20 with no transfer tax.
- `mainToken` stays Unset until it is deployed and locked with `setAndLockMainToken`. Until that lock, the 20% buyback share accumulates in `pendingBuybackOKB` and `executeBuybackAndBurn` reverts.

Launch quotes are OKB, USDC, or one of the verified Backed xStock wrappers listed below. USDG and USDT0 are routing hops only. They are not launch quotes.

## X Layer Mainnet (196) addresses

### Quote pairs

| Pair | Symbol | Address | Decimals |
| --- | --- | --- | --- |
| OKB / Wrapped OKB | OKB / WOKB | `0xe538905cf8410324e03A5A23C1c177a474D59b2b` | 18 |
| USD Coin | USDC | `0xB6CEceAB302E2E4948951eE7843FC24E92933061` | 6 |
| NVIDIA xStock | wNVDAx | `0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5` | 18 |
| Tesla xStock | wTSLAx | `0xc3FdBe3A68EE5dE461D30415a8165cf9Aefe1171` | 18 |
| SpaceX xStock | wSPCXx | `0x8e2eeD8b8B5E13Ea7BF38e50d7821d2C57309072` | 18 |
| Apple xStock | wAAPLx | `0x943BF64D566c32A2Bcd41AC92FB63C111cC9De8f` | 18 |
| SPY xStock | wSPYx | `0xE7E553Cd128F0011777323A0b44a7b96EA1CB540` | 18 |
| Coinbase xStock | wCOINx | `0x44C7eD7fFDF8465c9d27F60AEC845EEd3d49d56e` | 18 |
| MicroStrategy xStock | wMSTRx | `0x30987adF0B11dc698438a99BA04ec3a1AB2c7EaB` | 18 |
| Meta xStock | wMETAx | `0xe840946FfEBCd66B7C4E95095effaFaDfa0D0e56` | 18 |
| Alphabet xStock | wGOOGLx | `0xf8c5308F80E459bb53d9EbE689854d9cBb2Caa6f` | 18 |
| Amazon xStock | wAMZNx | `0x910cabdE3EBa7Fc1Ce64fD14bD680b9f60fA0F90` | 18 |
| Microsoft xStock | wMSFTx | `0x166Fbe68274b6a47e025F4ba17388c539f1fa1d0` | 18 |
| Robinhood xStock | wHOODx | `0x59801175a9b2248F9bf4Ba7f82E17045C4672ec8` | 18 |
| Circle xStock | wCRCLx | `0xb11134F14d5B94DB60d4599DfdC3bF1bbA2150e8` | 18 |

### Uniswap V3 and routing

| Contract | Address |
| --- | --- |
| UniswapV3Factory | `0x4B2ab38DBF28D31D467aA8993f6c2585981D6804` |
| NonfungiblePositionManager | `0x315e413A11AB0df498eF83873012430ca36638Ae` |
| SwapRouter02 | `0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA` |
| QuoterV2 | `0xD1b797D92d87B688193A2B976eFc8D577D204343` |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` |
| USDG hop | `0x4ae46a509F6b1D9056937BA4500cb143933D2dc8` |
| USDT0 hop | `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` |

OKPad factory, locker, fee router, and tax router addresses are unset in this tree until a mainnet deployment is published. The web app shows zeros and an awaiting-deployment state until those addresses are set.

## Tests and build

Offline Foundry tests do not need an RPC. Fork tests use X Layer Mainnet.

```
cd contracts
forge test --no-match-path "*Fork*" -vv
forge test --match-path "*Fork*" --fork-url https://rpc.xlayer.tech -vv
```

Build the contracts, then check that the web ABIs match the compiled artifacts:

```
cd contracts
forge build
cd ..
node web/scripts/check-abi.mjs
```

Install and build the web app:

```
cd web && npm ci && npm run build
```

Deploy with an environment private key. Do not put a key in the repository.

```
cd contracts
PRIVATE_KEY=... forge script script/DeployMainnet.s.sol --rpc-url https://rpc.xlayer.tech --broadcast
```

After deploy, set `NEXT_PUBLIC_LAUNCHPAD_ADDRESS`, `NEXT_PUBLIC_FEE_ROUTER_ADDRESS`, `NEXT_PUBLIC_LP_LOCKER_ADDRESS`, `NEXT_PUBLIC_TAX_ROUTER_ADDRESS`, and `NEXT_PUBLIC_DEPLOY_BLOCK` for the web app.
