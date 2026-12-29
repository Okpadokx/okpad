# OKPad Ecosystem Integrations

Integration guide for DEX aggregators, price trackers, wallets, indexers, and AI agents that want to read or route OKPad launches on **X Layer Mainnet (chain ID 196)**.

## Network

| Item | Value |
| --- | --- |
| Chain | X Layer Mainnet |
| Chain ID | `196` |
| Public RPC | `https://rpc.xlayer.tech` (fallback `https://xlayerrpc.okx.com`) |
| Explorer | [OKX X Layer Explorer](https://www.okx.com/web3/explorer/xlayer) |
| Native gas token | OKB (18 decimals) |
| Deployment start block | `79809137` (V1.5 `FeeRouter`; `DirectLaunchFactory` was created in block `79809145`) |

## OKPad contracts (live V1.5)

All addresses below are taken from [`deployments/xlayer-196.json`](../deployments/xlayer-196.json) and [`web/lib/config.ts`](../web/lib/config.ts). All six contracts have an exact runtime match on Sourcify; the directly deployed contracts also have an exact creation match (checked Dec 29, 2026). V1.4 is superseded; see [`V1_4_MAINNET_VERIFICATION.md`](./V1_4_MAINNET_VERIFICATION.md) for its addresses when indexing older tokens.

| Contract | Address | Sourcify |
| --- | --- | --- |
| `DirectLaunchFactory` | `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529` | [exact match](https://repo.sourcify.dev/196/0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529) |
| `FeeRouter` | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` | [exact match](https://repo.sourcify.dev/196/0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a) |
| `LpLocker` | `0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060` | [exact match](https://repo.sourcify.dev/196/0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060) |
| `TaxRouter` | `0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621` | [exact match](https://repo.sourcify.dev/196/0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621) |
| `HolderDividendFactory` | `0x874383527c3d2a4284F0CeC661631B8ef2452661` | [exact match](https://repo.sourcify.dev/196/0x874383527c3d2a4284F0CeC661631B8ef2452661) |
| `HolderDividendPool` implementation | `0xFA7d22B5df7Da9250552715D381dcBd3F4710a33` | [exact match](https://repo.sourcify.dev/196/0xFA7d22B5df7Da9250552715D381dcBd3F4710a33) |
| Platform treasury | `0x3679a78B588e75877017875Da74ea62ea966239A` | EOA / receiver |

## Uniswap V3 on X Layer

From [`web/lib/chains.ts`](../web/lib/chains.ts):

| Contract | Address |
| --- | --- |
| Uniswap V3 Factory | `0x4B2ab38DBF28D31D467aA8993f6c2585981D6804` |
| Nonfungible Position Manager | `0x315e413A11AB0df498eF83873012430ca36638Ae` |
| Quoter V2 | `0xD1b797D92d87B688193A2B976eFc8D577D204343` |
| SwapRouter02 | `0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA` |
| WOKB (wrapped OKB) | `0xe538905cf8410324e03A5A23C1c177a474D59b2b` |

Every OKPad pool is a standard Uniswap V3 pool with fee tier `10000` (1%). The launched token and its quote asset are the pool's `token0`/`token1` in address order. The LP NFT is held by `LpLocker`, which has no withdrawal path.

## Launched pools (live snapshot, Dec 29, 2026)

Read from `GET https://okpad.family/api/snapshot?chain=mainnet`. New launches appear in the same endpoint and in the factory events below.

| Token | Token address | Pool | Quote |
| --- | --- | --- | --- |
| V14STD | `0x43D04e777669482C51401BF3305a585F4839e4a0` | `0xd09DD4B15445e0feCae3b0E912352Db09a499a94` | WOKB |

### Historical V1 pools

These pools were created by the superseded V1 `DirectLaunchFactory` (`0x404d34F44eE7774d87b2de1F67553b3B94b756bc`), which can be indexed from block `79646597`.

| Token | Token address | Pool | Quote |
| --- | --- | --- | --- |
| OKTEST | `0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F` | `0xbDCF0003F88ce0A8a8ed4039f16A9FB4E7e57596` | WOKB |
| OKTEST2 | `0xfBe8A51CB0E69461F220350CA68895a4B94a1A76` | `0x013ef8274D5cf651DaA182a9951170c5b43cB89A` | WOKB |
| OKTAX1 | `0xa16212393AA7C060fb468999bafF4f9fF3d8EC78` | `0x5eC0d8C2E1BcC07830ee96e8DdDDC1b53cd8635C` | WOKB |
| OKTAX2 | `0x049F4c038F6F9D813Bfcffa6E63f656318072526` | `0x5f55029B17Ee807544CC324DB2CE223EDA204fc1` | WOKB |
| OKRECIP | `0xB751991bdcf4e8244bf24D047Ca280051C83d8b6` | `0xA707a2a79dBa7ECb90307e3B859Bb1E2300876Bc` | WOKB |
| OKTAX3 | `0x28130bD14797Ae344988b454aD489382fB7c0267` | `0x84DD0534C3A77372b4f5a58812ACEcD8Af384207` | WOKB |

## Quote assets and token list

OKPad V1.5 supports 29 verified quote assets on X Layer: OKB (as WOKB), xBTC, xETH, xSOL, USDC, USDG, USDT0, and 22 wrapped tokenized equities. The canonical registry is [`web/lib/quotes.ts`](../web/lib/quotes.ts) and [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json).

A Uniswap Token Lists formatted file is published at [`tokenlists/xlayer-196.tokenlist.json`](../tokenlists/xlayer-196.tokenlist.json). Validate it with:

```bash
node tokenlists/validate.mjs
```

The validator checks the Uniswap Token List schema rules, EIP-55 checksums, duplicate addresses and symbols, and exact address/symbol/name/decimals parity with `web/lib/quotes.ts` and `deployments/xlayer-196-quotes.json`.

Note: the OKB quote entry uses the WOKB ERC-20 address, because pools hold wrapped OKB. The list uses the symbol `OKB`, matching the OKPad app.

## Discovering launches on-chain

Index `DirectLaunchFactory` (`0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529`) from block `79809137`:

```solidity
event TokenLaunched(
    address indexed token,
    address indexed creator,
    address indexed feeRecipient,
    address pool,
    uint256 positionId,
    uint256 startingMcOkb,
    string name,
    string symbol,
    string metadataURI
);
event QuotedLaunch(address indexed token, address indexed quote, uint256 startingMc, uint16 extraTaxBps);
```

- `TokenLaunched.pool` is the Uniswap V3 pool for the token.
- `QuotedLaunch` is emitted in the same launch and gives the quote asset. `DirectLaunchFactory.quoteOf(token)` returns the same value.
- `metadataURI` is a JSON string with `description`, `image`, `twitter`, `telegram`, and `website` fields. The web app accepts only `https://` and `ipfs://` URLs in those fields.
- Trades are standard Uniswap V3 `Swap` events on the pool. Tokens with `extraTaxBps > 0` charge that tax only when traded through `TaxRouter`; see [`docs/FEE_MODEL.md`](./FEE_MODEL.md).

An event schema and handlers are in [`indexer/`](../indexer/).

## DEX aggregators

- Route through Uniswap V3 SwapRouter02 or Quoter V2 with fee `10000` for the token/quote pair.
- Price quotes from `slot0` on the pool, using the quote asset decimals from the token list.
- For tokens launched with extra tax, direct pool swaps do not charge the optional tax; swaps through `TaxRouter` do.

## Price trackers (GeckoTerminal, DexScreener, OKX DEX, DefiLlama)

- Identify OKPad pools by the `TokenLaunched` event or by `LpLocker` owning the pool's LP NFT (`PositionLocked(token, tokenId)`).
- Pair each pool with its quote asset from `quoteOf(token)` and look up quote decimals in the token list.
- Token pages: `https://okpad.family/token/{tokenAddress}`.
- TVL for DefiLlama-style adapters: sum pool reserves of launched pools, converting quote reserves with the quote asset price.

## Wallets

- Add X Layer Mainnet (chain ID 196) and import quote assets from the token list.
- Launched tokens are standard ERC-20 tokens with 18 decimals and a fixed supply of `1,000,000,000`.

## HTTP API

| Endpoint | Description |
| --- | --- |
| `GET https://okpad.family/api/snapshot?chain=mainnet` | Protocol state, fee router totals, and all launched tokens |
| `GET https://okpad.family/api/token/{address}?chain=mainnet` | One launched token, or `token: null` |

See [`docs/API_REFERENCE.md`](./API_REFERENCE.md).

## SDKs and AI agents

- [`sdk/`](../sdk/): `@okpad/sdk` TypeScript SDK with addresses, quote registry, ABIs, and calldata builders.
- [`mcp/`](../mcp/): `@okpad/mcp` MCP server for agent reads and unsigned transaction building.
- [`web/public/llms.txt`](../web/public/llms.txt): machine-readable summary served at `https://okpad.family/llms.txt`.
- [`web/app/sitemap.ts`](../web/app/sitemap.ts) and [`web/public/robots.txt`](../web/public/robots.txt): search engine discovery.
