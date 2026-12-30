# Protocol Overview

OKPad is a token launchpad on X Layer Mainnet (chain ID `196`). Every launched token deploys with a fixed supply directly into a single-sided 1% Uniswap V3 pool, and its liquidity position NFT is locked permanently in [`LpLocker`](../contracts/src/LpLocker.sol).

## Launch Flow

```text
Creator calls launch() or launchQuoted()
  -> LaunchpadTokenDeployer creates fixed-supply ERC-20 (1,000,000,000 tokens, no mint, no pause)
  -> DirectLaunchFactory initializes a 1% Uniswap V3 pool and mints a single-sided full-range position
  -> Position NFT transfers to LpLocker (no withdraw path)
  -> Pool trading fees (1%) and optional TaxRouter tax (0-5%) flow to FeeRouter
  -> FeeRouter splits fees: 70% creator (or HolderDividendPool) / 10% treasury / 20% buyback reserve
```

Source: [`DirectLaunchFactory.sol`](../contracts/src/DirectLaunchFactory.sol), [`LaunchpadToken.sol`](../contracts/src/LaunchpadToken.sol), [`LpLocker.sol`](../contracts/src/LpLocker.sol), [`FeeRouter.sol`](../contracts/src/FeeRouter.sol).

## Fixed Token Properties

Every token created through [`DirectLaunchFactory`](../contracts/src/DirectLaunchFactory.sol) has the following properties enforced in bytecode:

- **Fixed supply:** `1,000,000,000 * 10**18` minted once at construction in [`LaunchpadToken.sol`](../contracts/src/LaunchpadToken.sol). There is no `mint` function.
- **No pause or blacklist:** `LaunchpadToken` has no pause switch, no freeze list, and no owner.
- **Permanent LP lock:** `LpLocker` holds the Uniswap V3 position NFT and has no function to withdraw liquidity or transfer the NFT out ([test](../contracts/test/OKPadLpLocker.t.sol)).
- **Tax cap:** Optional creator tax is capped at `500` bps (5%) in [`DirectLaunchFactory.sol`](../contracts/src/DirectLaunchFactory.sol) and cannot be changed after launch.
- **Optional initial buy:** The creator can optionally buy tokens in the same launch transaction using the pool's quote asset.

## Supported Quote Pairs

`DirectLaunchFactory` supports 29 allowlisted quote assets on X Layer Mainnet (`196`): OKB (WOKB), 3 stablecoins (USDG, USDT, USDC), 3 bridged crypto assets (xBTC, xETH, xSOL), and 22 Backed xStocks.

The canonical list of addresses, decimals, and routing hops is stored in [`deployments/xlayer-196-quotes.json`](../deployments/xlayer-196-quotes.json) and [`tokenlists/xlayer-196.tokenlist.json`](../tokenlists/xlayer-196.tokenlist.json). Quote asset verification tests live in [`OKPadQuoteRegistry.t.sol`](../contracts/test/OKPadQuoteRegistry.t.sol).

### Quote Asset Inclusion Criteria

A quote asset is allowlisted only if it meets all of the following conditions:

1. Standard ERC-20 transfer behavior (no fee-on-transfer, no rebasing, no transfer callbacks that break pool accounting).
2. Existing liquid Uniswap V3 pool on X Layer (`196`) to WOKB (1-hop) or through an allowlisted intermediate quote such as USDG to WOKB (2-hop) for buyback conversion.
3. Verified contract address on OKX Explorer and consistent decimals recorded in `deployments/xlayer-196-quotes.json`.
