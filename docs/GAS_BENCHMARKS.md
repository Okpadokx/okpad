# OKPad Gas Benchmarks

Measured gas for the core OKPad protocol actions, with the cost of each action in OKB and USD at a live X Layer mainnet (chain id `196`) gas price.

Every gas number below comes from `contracts/test/GasBenchmarks.t.sol` and is stored in [`contracts/snapshots/GasBenchmarks.json`](../contracts/snapshots/GasBenchmarks.json). The per-test gas totals are stored in [`contracts/.gas-snapshot`](../contracts/.gas-snapshot). Nothing here is estimated by hand.

## Environment

| Item | Value |
|---|---|
| Foundry | `forge Version: 1.10.1` (commit `7c15a1dd`) |
| Compiler | solc `0.8.33`, optimizer on, `optimizer_runs = 200`, `via_ir = true` (from `contracts/foundry.toml`) |
| Execution mode | Foundry isolation (default). Each top-level call from a test runs as its own transaction |
| Fixtures | Offline mocks only (`MockWOKB`, `MockQuoteERC20` 6-decimal quote, `MockV3Factory`, mock V4 PoolManager). No mainnet transaction was broadcast and no deployed contract was modified |

## How gas is measured

- **User transactions** (`FeeRouter`, `HolderDividendFactory`, `HolderDividendPool`, `OKPadV2Factory`): the benchmark makes the call as a top-level call and reads `vm.lastFrameGas()`. Under isolation this is the gas of that transaction, including the 21,000 intrinsic gas and calldata cost, **before refunds**. The refund counter is recorded separately. **Net gas = gas used − refund**, which is what the sender pays.
- **HolderDividendPool is an EIP-1167 minimal proxy.** The recorded number is the full call to the proxy, which is what a user's transaction pays. `forge test --gas-report` attributes gas to the implementation inside the `delegatecall`, so its rows for `claim` and `syncRewards` are lower than the proxy-call numbers here.
- **V2 hook callbacks** (`beforeSwap`, `afterSwap`) are never sent as transactions. The Uniswap V4 PoolManager calls them inside a swap. They are measured as nested calls from a wrapper contract that pranks the mock PoolManager, so they **exclude** the 21,000 intrinsic gas. "Swap hook overhead" is `beforeSwap` + `afterSwap` for one swap. It does not include the PoolManager's own swap gas.
- **First vs subsequent.** The first time a storage slot goes from zero to non-zero costs more than later updates. Where that matters, both cases are listed: the first fee accrual or the first holder reached through the dividend transfer hook, and the first swap on a pool vs later swaps.
- **Naming.** The brief's `FeeRouter.accrueNative` is `FeeRouter.routeFee` in the code, and `accrueQuote` is `FeeRouter.routeFeeToken`. The contracts have no functions named `accrueNative` or `accrueQuote`.

## Live X Layer gas price and OKB price

Sampled on Mon Dec 28, 2026 at 3:10 PM ET:

| Input | Value | Source |
|---|---|---|
| Chain id | `196` (`0xc4`) | `eth_chainId` on `https://rpc.xlayer.tech` |
| `eth_gasPrice` | `0x1312d01` = **20,000,001 wei** (0.020000001 gwei) | `https://rpc.xlayer.tech` |
| Latest block base fee | 20,000,000 wei (block 79,719,587, 3:10 PM ET) | `eth_getBlockByNumber` on `https://rpc.xlayer.tech` |
| OKB/USD | **$86.33** (CoinGecko update 3:09 PM ET) | `https://api.coingecko.com/api/v3/simple/price?ids=okb&vs_currencies=usd` |
| OKB-USDT cross-check | 86.38 (3:10 PM ET) | OKX public ticker `OKB-USDT` |

Cost formulas:

- `OKB cost = net gas × 20,000,001 / 10^18`
- `USD cost = OKB cost × 86.33`

Gas prices and OKB prices change, so re-sample both before quoting these costs later.

## Results

| Area | Operation | Gas used (before refund) | Refund | Net gas | OKB cost (net gas) | USD cost (net gas) |
|---|---|---:|---:|---:|---:|---:|
| FeeRouter | `routeFee` (native OKB accrual, "accrueNative") — first accrual for recipient | 175,317 | 0 | 175,317 | 0.000003506340 | 0.000303 |
| FeeRouter | `routeFee` (native OKB accrual) — subsequent accrual | 72,717 | 0 | 72,717 | 0.000001454340 | 0.000126 |
| FeeRouter | `routeFeeToken` (ERC-20 quote accrual, "accrueQuote") — first accrual | 147,130 | 0 | 147,130 | 0.000002942600 | 0.000254 |
| FeeRouter | `routeFeeToken` (ERC-20 quote accrual) — subsequent accrual | 78,730 | 0 | 78,730 | 0.000001574600 | 0.000136 |
| FeeRouter | `claimCreatorFees` (native OKB) | 40,208 | 7,600 | 32,608 | 0.000000652160 | 0.000056 |
| FeeRouter | `claimCreatorFeesQuote` (ERC-20 quote) | 67,160 | 7,600 | 59,560 | 0.000001191200 | 0.000103 |
| FeeRouter | `claimTreasuryFees` (native OKB) | 41,182 | 7,600 | 33,582 | 0.000000671640 | 0.000058 |
| FeeRouter | `claimTreasuryFeesQuote` (ERC-20 quote) | 67,618 | 7,600 | 60,018 | 0.000001200360 | 0.000104 |
| Holder dividends | `HolderDividendFactory.deployPoolForLaunch` (EIP-1167 clone + initialize) | 591,814 | 0 | 591,814 | 0.000011836281 | 0.001022 |
| Holder dividends | `LaunchpadToken` transfer hook — first holder of a dividend token | 165,854 | 0 | 165,854 | 0.000003317080 | 0.000286 |
| Holder dividends | `LaunchpadToken` transfer hook — second holder of a dividend token | 145,970 | 0 | 145,970 | 0.000002919400 | 0.000252 |
| Holder dividends | `HolderDividendPool.syncRewards` (native OKB) | 330,501 | 47,400 | 283,101 | 0.000005662020 | 0.000489 |
| Holder dividends | `HolderDividendPool.claim` (native OKB) | 117,901 | 19,900 | 98,001 | 0.000001960020 | 0.000169 |
| OKPad V2 (not deployed) | `OKPadV2Factory.registerAndInitializePool` — anti-snipe Off | 483,423 | 0 | 483,423 | 0.000009668460 | 0.000835 |
| OKPad V2 (not deployed) | `OKPadV2Factory.registerAndInitializePool` — anti-snipe Medium20s, 1 exempt wallet | 483,621 | 0 | 483,621 | 0.000009672420 | 0.000835 |
| OKPad V2 (not deployed) | `OKPadV2Hook.beforeSwap` — buy, after decay | 14,007 | 0 | 14,007 | 0.000000280140 | 0.000024 |
| OKPad V2 (not deployed) | `OKPadV2Hook.afterSwap` — buy, after decay, first swap on pool | 22,173 | 0 | 22,173 | 0.000000443460 | 0.000038 |
| OKPad V2 (not deployed) | Swap hook overhead (beforeSwap + afterSwap) — buy, after decay, first swap | 36,180 | 0 | 36,180 | 0.000000723600 | 0.000062 |
| OKPad V2 (not deployed) | `OKPadV2Hook.beforeSwap` — buy, after decay, subsequent swap | 14,007 | 0 | 14,007 | 0.000000280140 | 0.000024 |
| OKPad V2 (not deployed) | `OKPadV2Hook.afterSwap` — buy, after decay, subsequent swap | 22,173 | 0 | 22,173 | 0.000000443460 | 0.000038 |
| OKPad V2 (not deployed) | Swap hook overhead (beforeSwap + afterSwap) — buy, after decay, subsequent swap | 36,180 | 0 | 36,180 | 0.000000723600 | 0.000062 |
| OKPad V2 (not deployed) | `OKPadV2Hook.beforeSwap` — sell, after decay, first swap on pool | 14,007 | 0 | 14,007 | 0.000000280140 | 0.000024 |
| OKPad V2 (not deployed) | `OKPadV2Hook.afterSwap` — sell, after decay, first swap on pool | 22,184 | 0 | 22,184 | 0.000000443680 | 0.000038 |
| OKPad V2 (not deployed) | Swap hook overhead (beforeSwap + afterSwap) — sell, after decay, first swap | 36,191 | 0 | 36,191 | 0.000000723820 | 0.000062 |
| OKPad V2 (not deployed) | `OKPadV2Hook.beforeSwap` — buy, during 20s anti-snipe window | 14,343 | 0 | 14,343 | 0.000000286860 | 0.000025 |
| OKPad V2 (not deployed) | `OKPadV2Hook.afterSwap` — buy, during 20s anti-snipe window | 22,509 | 0 | 22,509 | 0.000000450180 | 0.000039 |
| OKPad V2 (not deployed) | Swap hook overhead (beforeSwap + afterSwap) — buy, during anti-snipe | 36,852 | 0 | 36,852 | 0.000000737040 | 0.000064 |

### Key numbers

- Native fee accrual (`FeeRouter.routeFee`): 175,317 gas on the first accrual for a recipient, 72,717 gas on later accruals.
- ERC-20 quote fee accrual (`FeeRouter.routeFeeToken`): 147,130 gas first, 78,730 gas later.
- `claimCreatorFees`: 40,208 gas before refund, 7,600 refund, **32,608 net**.
- `claimTreasuryFees`: 41,182 gas before refund, 7,600 refund, **33,582 net**.
- `HolderDividendFactory.deployPoolForLaunch`: 591,814 gas.
- `LaunchpadToken` dividend transfer hook: 165,854 gas for the first holder, 145,970 gas for a second holder.
- `HolderDividendPool.syncRewards`: 330,501 before refund, **283,101 net**. In this benchmark the configured `LpLocker` address has no code, so LP fee collection is skipped and the figure does not include collecting real LP fees.
- `HolderDividendPool.claim`: 117,901 before refund, 19,900 refund, **98,001 net**. `claim()` settles the caller's completed rounds but does not call `syncRewards()`.
- `OKPadV2Factory.registerAndInitializePool`: 483,423 gas (anti-snipe Off), 483,621 gas (Medium20s, 1 exempt wallet). V2 is not deployed on mainnet.
- V2 swap hook overhead: 36,180 gas on a buy after anti-snipe decay, 36,191 gas on a sell after anti-snipe decay, and 36,852 gas on a buy during the 20s anti-snipe window.

At the sampled gas price, every action above costs less than 0.00001 OKB (less than $0.001).

## Reproduce

```bash
cd contracts
git submodule update --init --recursive

# Per-operation gas + refunds -> contracts/snapshots/GasBenchmarks.json
forge test --match-path test/GasBenchmarks.t.sol -vv

# Gas report (note: proxy implementations are reported inside the delegatecall)
forge test --match-path test/GasBenchmarks.t.sol --gas-report

# Refresh the committed full snapshot (all non-fork suites, including the benchmarks)
forge snapshot --no-match-path "*Fork*" --snap .gas-snapshot
forge snapshot --check --no-match-path "*Fork*" --snap .gas-snapshot

# Live gas price
curl -s -X POST https://rpc.xlayer.tech -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_gasPrice","params":[]}'
```

Note: `forge snapshot --match-path test/GasBenchmarks.t.sol --snap .gas-snapshot` rewrites `.gas-snapshot` with only the benchmark rows and drops every other suite. Use the `--no-match-path "*Fork*"` form above to keep the full file. To refresh only `snapshots/GasBenchmarks.json`, run `forge test --match-path test/GasBenchmarks.t.sol`.

The benchmark suite also runs as part of CI (`forge test --no-match-path "*Fork*"`).

## Caveats

- Offline mocks stand in for WOKB, the quote ERC-20, and the V4 PoolManager. A real quote token with different transfer logic, or a real PoolManager, can change gas by the difference in token or callback overhead.
- Calldata for these calls uses fixed benchmark addresses and amounts. Different argument bytes (zero vs non-zero bytes) change calldata gas slightly.
- V2 hook overhead excludes the PoolManager swap itself and the 21,000 intrinsic transaction gas, because the callbacks run inside the swap transaction.
