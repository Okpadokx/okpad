# Architecture

OKPad V1.1 launches tokens directly into Uniswap V3 on OKX X Layer Mainnet (chain ID `196`). This document describes the deployed V1.1 system. Items marked Planned are not live.

## Contracts

| Contract | Role | Mainnet address |
| --- | --- | --- |
| `DirectLaunchFactory` | Creates the ERC-20, creates or reuses the Uniswap V3 1% pool, mints the single-sided position, charges the launch fee, and stores launch metadata | `0x6312F9f362d13fc18b1CD38ADECf451175b55b74` |
| `LpLocker` | Holds each launch LP NFT permanently and collects pool fees | `0xA4863CAFbD7B000920481DE217A37bF024D1AD30` |
| `FeeRouter` | Splits collected fees and holds claimable balances | `0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87` |
| `TaxRouter` | Applies the optional immutable launch tax on OKPad-routed buys and sells | `0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed` |
| `HolderDividendFactory` | Creates a deterministic dividend pool for each token with Holder Dividends enabled | `0x55E83fdbEc49Ed22a901C843b3c66f888568F91b` |
| `HolderDividendPool` (implementation) | Template for per-token staking and dividend claim contracts | `0x0d640057570704Df3258E54C72049e12C2CACe59` |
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
5. Buyback and burn uses the main platform token. `mainToken` is currently unset, so the 20% share accumulates in `pendingBuybackOKB`. After the owner calls the one-shot `setAndLockMainToken`, `executeBuybackAndBurn` can buy the main token and burn it.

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
