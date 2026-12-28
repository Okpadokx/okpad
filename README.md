# OKPad

OKPad is a direct-to-Uniswap V3 token launchpad on OKX X Layer Mainnet (chain ID `196`).

- Site: [https://okpad.family](https://okpad.family)
- X: [@okpadfamily](https://x.com/okpadfamily)
- Source: [https://github.com/Okpadokx/okpad](https://github.com/Okpadokx/okpad)
- Deployment manifest: [`deployments/xlayer-196.json`](deployments/xlayer-196.json)

Each launch mints a fixed supply of 1,000,000,000 tokens and deposits the full supply as single-sided Uniswap V3 liquidity from block 1. The LP NFT is locked in `LpLocker`. The gas token is OKB.

## Status

V1 contracts were deployed to X Layer Mainnet `196` on Dec 27, 2026 (first deployment transaction in block 79646593, 18:53 EST). A live test launch, `OKTEST`, was launched, bought, sold, and had its fees collected and claimed on mainnet the same day.

The web app uses Privy for sign-in and reads X Layer through a same-origin RPC proxy at `/api/rpc`.

## X Layer Mainnet (196) deployment

| Contract | Address | Explorer |
| --- | --- | --- |
| DirectLaunchFactory | `0x404d34F44eE7774d87b2de1F67553b3B94b756bc` | [view](https://www.okx.com/web3/explorer/xlayer/address/0x404d34F44eE7774d87b2de1F67553b3B94b756bc) |
| FeeRouter | `0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A` | [view](https://www.okx.com/web3/explorer/xlayer/address/0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A) |
| LpLocker | `0xF843eB7764B600ed269A7268eAAf5148449ABa79` | [view](https://www.okx.com/web3/explorer/xlayer/address/0xF843eB7764B600ed269A7268eAAf5148449ABa79) |
| TaxRouter | `0x9916b85f6fcf412290fBc3Fd3262d510727da922` | [view](https://www.okx.com/web3/explorer/xlayer/address/0x9916b85f6fcf412290fBc3Fd3262d510727da922) |
| Platform Treasury | `0x3679a78B588e75877017875Da74ea62ea966239A` | [view](https://www.okx.com/web3/explorer/xlayer/address/0x3679a78B588e75877017875Da74ea62ea966239A) |
| Deployer / owner | `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` | [view](https://www.okx.com/web3/explorer/xlayer/address/0xf9CA8656f11e9F867363fD42A737C6837244bA1A) |
| Main Platform Token | Unset (`0x0000000000000000000000000000000000000000`), locked reserve | |

`FeeRouter.mainToken()` returns the zero address and `mainTokenLocked()` returns `false`. Until the owner calls `setAndLockMainToken`, the 20% buyback share accumulates in `pendingBuybackOKB` and `executeBuybackAndBurn` reverts. The lock is one-shot.

### Live test launch: OKTEST

| Item | Value |
| --- | --- |
| Token | OKPad Test (`OKTEST`) [`0x783140dddc0bca81ba0a293d5f0df47c379d2e3f`](https://www.okx.com/web3/explorer/xlayer/address/0x783140dddc0bca81ba0a293d5f0df47c379d2e3f) |
| Pool | [`0xbdcf0003f88ce0a8a8ed4039f16a9fb4e7e57596`](https://www.okx.com/web3/explorer/xlayer/address/0xbdcf0003f88ce0a8a8ed4039f16a9fb4e7e57596) |
| Quote | WOKB `0xe538905cf8410324e03A5A23C1c177a474D59b2b` |
| Starting market cap preset | 32 OKB |
| Launch tax | 0 bps |
| LP NFT token ID | `97322`, owned by `LpLocker` `0xF843eB7764B600ed269A7268eAAf5148449ABa79` |

Mainnet proof transactions (all status `0x1`):

| Step | Transaction | Block | Gas used |
| --- | --- | --- | --- |
| Launch OKTEST | [`0x278a2f4a…0ba0a7`](https://www.okx.com/web3/explorer/xlayer/tx/0x278a2f4a645301172191bc973810d0c5eb25f02a59f621b679b71315930ba0a7) | 79646762 | 6,238,566 |
| Buy with 0.05 OKB | [`0x98049c69…ed61a7`](https://www.okx.com/web3/explorer/xlayer/tx/0x98049c69e6e285c2afe222cded8fad42d167554aa4d50824d10d36d391ed61a7) | 79647002 | 230,061 |
| Approve | [`0x871302d1…fa305`](https://www.okx.com/web3/explorer/xlayer/tx/0x871302d1ca03e30be401febf0ad53715a036c8c8bd6f4d10af3a1a180d8fa305) | 79647017 | 46,017 |
| Sell back to OKB | [`0xffa86a06…c14f`](https://www.okx.com/web3/explorer/xlayer/tx/0xffa86a060dde06f3f91584eb503f47fc70107de50750e2fb9fd5f7569d01c14f) | 79647028 | 187,997 |
| Collect fees | [`0x2fcd1c31…c2620`](https://www.okx.com/web3/explorer/xlayer/tx/0x2fcd1c316ba93874bd05bf6c277dac71287fc006e4b0c72047be0a05f37c2620) | 79647049 | 523,690 |
| Claim creator fees | [`0x887d18f6…aac70`](https://www.okx.com/web3/explorer/xlayer/tx/0x887d18f6141442acb4a99ae41efe1dadc7e3226166fdf822bbf63cc7aa2aac70) | 79647070 | 32,379 |

Recorded results from that run:

- The 0.05 OKB buy received `1546966205493804557422680` wei of OKTEST.
- Selling the full position returned `0.049005758102516591` OKB and left an OKTEST balance of 0.
- The launch fee paid to the treasury was `0.01` OKB.
- Collected fees totalled `989299554201560` wei, split into `692509687941092` creator (70%), `98929955420156` treasury (10%), and `197859910840312` buyback reserve (20%).
- The creator share was claimed. The treasury share was still claimable, and the buyback share was still pending because the main token is unset.

Full transaction hashes, blocks, and gas figures are in [`deployments/xlayer-196.json`](deployments/xlayer-196.json).

## Architecture

- `DirectLaunchFactory` creates the token, opens or reuses the Uniswap V3 1% pool, and records the launch. The launch fee is `0.01 OKB` (`launchFeeOKB()`, verified on-chain).
- `LpLocker` holds the LP NFT permanently. It has no withdraw, decrease, transfer, or rescue path. Anyone can collect pool fees through the locker.
- `FeeRouter` splits collected fees 70% to the creator fee recipient, 10% to the platform treasury, and 20% to buyback and burn (`CREATOR_BPS = 7000`, `TREASURY_BPS = 1000`, `BUYBACK_BPS = 2000`). The creator share is the remainder after the 10% and 20% cuts, so no wei is left unassigned.
- `TaxRouter` collects an optional immutable launch tax on OKPad-routed buys and sells. The web app offers 0%, 1%, 2%, or 3%. The contract hard cap is 5% (500 bps, `MAX_EXTRA_TAX_BPS`). The launch token itself stays a standard ERC-20 with no transfer tax.
- `mainToken` stays unset until it is deployed and locked with `setAndLockMainToken`.

More detail: [ARCHITECTURE.md](ARCHITECTURE.md) and [SECURITY.md](SECURITY.md).

## Quote pairs

`DirectLaunchFactory.allowedQuoteCount()` returns 15 on mainnet, and `quoteConfig(address)` reports each pair below as allowed. USDG and USDT0 are routing hops only. They are not launch quotes.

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

## Web app

The app is Next.js 15 (`web/`) with viem.

- **Privy auth** (`@privy-io/react-auth` 3.54.0). Login methods are wallet, email, passkey, and X (`twitter`). Embedded Ethereum wallets are created on login for users without a wallet. The account menu supports profile, copy address, export for embedded wallets, switch wallet, and disconnect. The public Privy app ID defaults to `cmy6itjv901vk0hl9yeyuzvdx` and can be overridden with `NEXT_PUBLIC_PRIVY_APP_ID`.
- **Same-origin RPC proxy** (`web/app/api/rpc/route.ts`). Browser reads go to `/api/rpc`, which forwards an allowlist of read-only JSON-RPC methods to X Layer and spaces upstream calls to avoid public-RPC rate limits.
- **Pages**: `/`, `/docs`, `/leaderboard`, `/profile`, `/profile/[address]`, `/token/[address]`.

Public configuration lives in `web/lib/config.ts` and `web/.env.example`.

## Repository layout

```
contracts/                 Foundry project (Solidity 0.8.33)
  src/                     DirectLaunchFactory, FeeRouter, LpLocker, TaxRouter, LaunchpadToken
  test/                    Unit, fuzz, invariant, and X Layer mainnet fork tests
  script/                  Deploy and verification scripts
web/                       Next.js app
  app/api/rpc/route.ts     Same-origin RPC proxy
  scripts/check-abi.mjs    Checks web ABIs against compiled contracts
  scripts/e2e-ui.mjs       Playwright UI checks, mobile 390x844 and desktop 1280x800
  scripts/e2e-fork.mjs     Playwright wallet-flow checks against a local fork
deployments/xlayer-196.json  Public mainnet deployment manifest
.github/workflows/ci.yml   CI: forge build + offline tests, ABI check, Next.js build
```

## Tests and build

Results below were reproduced locally on Dec 27, 2026 with Foundry 1.10.1.

| Suite | Command | Result |
| --- | --- | --- |
| Offline unit + fuzz + invariant | `forge test --no-match-path "*Fork*" -vv` | 13 passed, 0 failed (fuzz runs: 1000; invariant: 128 runs x 64 depth) |
| X Layer mainnet fork | `forge test --match-path "*Fork*" --fork-url https://rpc.xlayer.tech -vv` | 15 passed, 0 failed |
| Total Foundry | both commands | 28 passed, 0 failed |
| ABI sync | `node web/scripts/check-abi.mjs` | passed |
| Web build | `cd web && npm ci && npm run build` | passed |

Offline tests do not need an RPC:

```
cd contracts
forge build
forge test --no-match-path "*Fork*" -vv
```

Fork tests run against X Layer Mainnet:

```
cd contracts
forge test --match-path "*Fork*" --fork-url https://rpc.xlayer.tech -vv
```

Check that the web ABIs match the compiled contracts, then build the web app:

```
cd contracts && forge build && cd ..
node web/scripts/check-abi.mjs
cd web && npm ci && npm run build
```

Playwright end-to-end checks run at mobile `390x844` and desktop `1280x800`. They write screenshots to `/opt/cursor/artifacts`. `e2e-ui.mjs` checks page rendering, docs sections, layout overflow, console errors, and the Privy connect modal. `e2e-fork.mjs` checks wallet flows against a local fork and needs test keys in the environment.

```
cd web
npm run build && npm start
npx playwright install chromium
node scripts/e2e-ui.mjs
E2E_PRIVATE_KEY=... E2E_POOR_PRIVATE_KEY=... node scripts/e2e-fork.mjs
```

CI (`.github/workflows/ci.yml`) runs on pushes to `main` and on pull requests: `forge build`, offline `forge test`, the ABI check, and `npm run build`.

## Deploy contracts

Deploy with an environment private key. Do not put a key in the repository.

```
cd contracts
PRIVATE_KEY=... forge script script/DeployMainnet.s.sol --rpc-url https://rpc.xlayer.tech --broadcast
```

## Roadmap: Planned (V2)

Everything in this section is **Planned (V2)**. None of it is deployed or live in V1.

- Uniswap V4 hook launchpad and a Launchpad SDK.
- Optional creator Buyback & Vest. With it enabled, the planned split is 13.5% treasury and 27% buyback and burn.
- Optional immutable creator tax paid 100% to the creator, or to holder fee sharing.
- 3-second anti-snipe fee decay.
- Market-cap milestone fee unlocks.
- Ticker protection.

## License

Contracts are MIT licensed (SPDX headers in `contracts/src`).
