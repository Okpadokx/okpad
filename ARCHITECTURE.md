# Architecture

OKPad V1.4 launches tokens directly into Uniswap V3 on OKX X Layer Mainnet (chain ID `196`). This document describes the deployed V1.4 system. Items marked Planned are not live.

## Contracts

| Contract | Role | Mainnet address |
| --- | --- | --- |
| `DirectLaunchFactory` | Creates the ERC-20, creates or reuses the Uniswap V3 1% pool, mints the single-sided position, charges the launch fee, and stores launch metadata | `0xB168b75fb978f0133A414F75a351142eF78Af874` |
| `LpLocker` | Holds each launch LP NFT permanently and collects pool fees | `0x9eBF608FeD22f5C149784Ff2a11a1B62D36fd2Cb` |
| `FeeRouter` | Splits collected fees and holds claimable balances | `0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8` |
| `TaxRouter` | Applies the optional immutable launch tax on OKPad-routed buys and sells | `0xb88aE7D084ee1369A5b7ec60d62b9004eF2D5D9E` |
| `HolderDividendFactory` | Creates a deterministic dividend pool for each token with Holder Dividends enabled | `0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca` |
| `HolderDividendPool` (implementation) | Template for per-token dividend pools (V1.4 live: staking; V1.5: automatic on-chain time-weighted rounds with keeper push + `claim()` fallback) | `0xe36c8Bf16a20f5045173524D5b40Ab2f86549B5E` |
| `LaunchpadTokenDeployer` *(V1.5)* | Extracted CREATE2 deployer for `LaunchpadToken` (`setFactory`, `predict`, `deploy`) giving `DirectLaunchFactory` EIP-170 headroom | Pre-deploy (V1.5) |
| Platform Treasury | Receives the 10% treasury share and the launch fee | `0x3679a78B588e75877017875Da74ea62ea966239A` |

See [`deployments/xlayer-196.json`](deployments/xlayer-196.json) for deployment transactions.

## Launch flow

1. The creator picks a name, symbol, quote asset, starting market-cap preset, optional fee recipient, and optional tax.
2. The creator pays the launch fee, `0.01 OKB` (`launchFeeOKB`).
3. `DirectLaunchFactory` deploys a `LaunchpadToken` with a fixed supply of 1,000,000,000. The token has no mint authority and no transfer tax.
4. The full supply is placed as single-sided liquidity in a Uniswap V3 pool with the chosen quote.
5. The LP NFT is transferred to `LpLocker`, which records the position for that token.
6. An optional first buy can be included in the launch transaction.

## Quote assets

29 quote assets are allowed on mainnet (`allowedQuoteCount() == 29`): OKB (via WOKB), xBTC, xETH, xSOL, USDC, USDG, USDT0, and 22 wrapped tokenized equities. Each quote has three starting market-cap presets. See [`docs/QUOTES.md`](./docs/QUOTES.md) for the full list.

## Fee flow

1. Anyone can call `LpLocker` to collect accrued fees from a locked position.
2. Collected fees are routed to `FeeRouter`.
3. `FeeRouter` splits each fee:
   - 70% creator fee recipient (`CREATOR_BPS = 7000`, paid as the remainder)
   - 10% platform treasury (`TREASURY_BPS = 1000`)
   - 20% buyback and burn reserve (`BUYBACK_BPS = 2000`)
4. Creators call `claimCreatorFees` or `claimCreatorFeesQuote`. The treasury calls `claimTreasuryFees` or `claimTreasuryFeesQuote`.
5. Buyback and burn uses the main platform token. `mainToken` is currently unset, so the 20% share accumulates in `pendingBuybackOKB`. After the owner calls the one-shot `setAndLockMainToken`, buybacks can run. On V1.4 they were executor-only `executeBuybackAndBurn` calls; on V1.5 anyone can trigger paced buybacks with `pokeBuyback()`, and quote reserves are converted with `convertQuoteToBuyback(address quote)` (see [`docs/FEES_AND_BUYBACK.md`](./docs/FEES_AND_BUYBACK.md)).

## Optional launch tax

`TaxRouter` charges an extra tax only on swaps routed through it. The tax is set once at launch and stored in `extraTaxBpsOf`. The contract rejects values above 500 bps (`MAX_EXTRA_TAX_BPS`). The web app offers 0%, 1%, 2%, and 3%. Collected tax is routed through `FeeRouter`. Direct swaps against the Uniswap V3 pool bypass `TaxRouter`, because the token itself has no transfer tax.

## Web app

- Next.js 15 app in `web/`, using viem for chain reads and writes.
- Privy (`@privy-io/react-auth` 3.54.0) handles sign-in with wallet, email, passkey, or X, and creates embedded Ethereum wallets for users without a wallet.
- `web/app/api/rpc/route.ts` is a same-origin JSON-RPC proxy. It forwards an allowlist of read-only methods to X Layer RPC endpoints and queues upstream calls.
- Contract addresses and the public Privy app ID are set in `web/lib/config.ts`, with optional `NEXT_PUBLIC_*` overrides listed in `web/.env.example`.
- `web/scripts/check-abi.mjs` verifies that the frontend ABIs match the compiled Foundry artifacts.

## Planned (V2)

Not deployed. Planned for a Uniswap V4 hook design: Launchpad SDK, optional creator Buyback & Vest (13.5% treasury / 27% buyback and burn when enabled), optional 100% creator tax, 3-second anti-snipe decay, market-cap milestone fee unlocks, and ticker protection.
