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
- **HolderDividendPool is an EIP-1167 minimal proxy.** The recorded number is the full call to the proxy, which is what a user's transaction pays. `forge test --gas-report` attributes gas to the implementation inside the `delegatecall`, so its rows for `stake`, `unstake`, `claim`, and `syncRewards` are lower than the proxy-call numbers here.
- **V2 hook callbacks** (`beforeSwap`, `afterSwap`) are never sent as transactions. The Uniswap V4 PoolManager calls them inside a swap. They are measured as nested calls from a wrapper contract that pranks the mock PoolManager, so they **exclude** the 21,000 intrinsic gas. "Swap hook overhead" is `beforeSwap` + `afterSwap` for one swap. It does not include the PoolManager's own swap gas.
- **First vs subsequent.** The first time a storage slot goes from zero to non-zero costs more than later updates. Where that matters, both cases are listed: the first fee accrual or first staker, and the first swap on a pool vs later swaps.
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
| FeeRouter | `routeFee` (native OKB accrual, "accrueNative") — first accrual for recipient | 174,755 | 0 | 174,755 | 0.000003495100 | 0.000302 |
| FeeRouter | `routeFee` (native OKB accrual) — subsequent accrual | 72,155 | 0 | 72,155 | 0.000001443100 | 0.000125 |
| FeeRouter | `routeFeeToken` (ERC-20 quote accrual, "accrueQuote") — first accrual | 146,305 | 0 | 146,305 | 0.000002926100 | 0.000253 |
| FeeRouter | `routeFeeToken` (ERC-20 quote accrual) — subsequent accrual | 77,905 | 0 | 77,905 | 0.000001558100 | 0.000135 |
| FeeRouter | `claimCreatorFees` (native OKB) | 39,979 | 7,600 | 32,379 | 0.000000647580 | 0.000056 |
| FeeRouter | `claimCreatorFeesQuote` (ERC-20 quote) | 66,864 | 7,600 | 59,264 | 0.000001185280 | 0.000102 |
| FeeRouter | `claimTreasuryFees` (native OKB) | 40,533 | 7,600 | 32,933 | 0.000000658660 | 0.000057 |
| FeeRouter | `claimTreasuryFeesQuote` (ERC-20 quote) | 66,997 | 7,600 | 59,397 | 0.000001187940 | 0.000103 |
| Holder dividends | `HolderDividendFactory.deployPool` (EIP-1167 clone + initialize) | 260,653 | 0 | 260,653 | 0.000005213060 | 0.000450 |
| Holder dividends | `HolderDividendPool.stake` — first staker | 206,015 | 0 | 206,015 | 0.000004120300 | 0.000356 |
| Holder dividends | `HolderDividendPool.stake` — second staker | 154,715 | 2,800 | 151,915 | 0.000003038300 | 0.000262 |
| Holder dividends | `HolderDividendPool.syncRewards` (native OKB, pulls from FeeRouter) | 129,030 | 10,400 | 118,630 | 0.000002372600 | 0.000205 |
| Holder dividends | `HolderDividendPool.claim` (native OKB, includes sync) | 208,049 | 41,609 | 166,440 | 0.000003328800 | 0.000287 |
| Holder dividends | `HolderDividendPool.unstake` (partial, next block) | 113,692 | 2,800 | 110,892 | 0.000002217840 | 0.000191 |
| OKPad V2 (not deployed) | `OKPadV2Factory.registerAndInitializePool` — anti-snipe Off | 483,379 | 0 | 483,379 | 0.000009667580 | 0.000835 |
| OKPad V2 (not deployed) | `OKPadV2Factory.registerAndInitializePool` — anti-snipe Medium20s, 1 exempt wallet | 483,577 | 0 | 483,577 | 0.000009671540 | 0.000835 |
| OKPad V2 (not deployed) | `OKPadV2Hook.beforeSwap` — buy, after decay | 11,722 | 0 | 11,722 | 0.000000234440 | 0.000020 |
| OKPad V2 (not deployed) | `OKPadV2Hook.afterSwap` — buy, after decay, first swap on pool | 119,079 | 0 | 119,079 | 0.000002381580 | 0.000206 |
| OKPad V2 (not deployed) | Swap hook overhead (beforeSwap + afterSwap) — buy, after decay, first swap | 130,801 | 0 | 130,801 | 0.000002616020 | 0.000226 |
| OKPad V2 (not deployed) | `OKPadV2Hook.beforeSwap` — buy, after decay, subsequent swap | 11,722 | 0 | 11,722 | 0.000000234440 | 0.000020 |
| OKPad V2 (not deployed) | `OKPadV2Hook.afterSwap` — buy, after decay, subsequent swap | 50,679 | 0 | 50,679 | 0.000001013580 | 0.000088 |
| OKPad V2 (not deployed) | Swap hook overhead (beforeSwap + afterSwap) — buy, after decay, subsequent swap | 62,401 | 0 | 62,401 | 0.000001248020 | 0.000108 |
| OKPad V2 (not deployed) | `OKPadV2Hook.beforeSwap` — sell, after decay, first swap on pool | 11,722 | 0 | 11,722 | 0.000000234440 | 0.000020 |
| OKPad V2 (not deployed) | `OKPadV2Hook.afterSwap` — sell, after decay, first swap on pool | 119,090 | 0 | 119,090 | 0.000002381800 | 0.000206 |
| OKPad V2 (not deployed) | Swap hook overhead (beforeSwap + afterSwap) — sell, after decay, first swap | 130,812 | 0 | 130,812 | 0.000002616240 | 0.000226 |
| OKPad V2 (not deployed) | `OKPadV2Hook.beforeSwap` — buy, during 20s anti-snipe window | 12,058 | 0 | 12,058 | 0.000000241160 | 0.000021 |
| OKPad V2 (not deployed) | `OKPadV2Hook.afterSwap` — buy, during 20s anti-snipe window | 119,415 | 0 | 119,415 | 0.000002388300 | 0.000206 |
| OKPad V2 (not deployed) | Swap hook overhead (beforeSwap + afterSwap) — buy, during anti-snipe | 131,473 | 0 | 131,473 | 0.000002629460 | 0.000227 |

### Key numbers

- Native fee accrual (`FeeRouter.routeFee`): 174,755 gas on the first accrual for a recipient, 72,155 gas on later accruals.
- ERC-20 quote fee accrual (`FeeRouter.routeFeeToken`): 146,305 gas first, 77,905 gas later.
- `claimCreatorFees`: 39,979 gas before refund, 7,600 refund, **32,379 net**.
- `claimTreasuryFees`: 40,533 gas before refund, 7,600 refund, **32,933 net**.
- `HolderDividendFactory.deployPool`: 260,653 gas.
- `HolderDividendPool.stake`: 206,015 gas for the first staker. 154,715 before refund, **151,915 net** for a second staker.
- `HolderDividendPool.syncRewards`: 129,030 before refund, **118,630 net**.
- `HolderDividendPool.claim`: 208,049 before refund, 41,609 refund, **166,440 net**.
- `HolderDividendPool.unstake`: 113,692 before refund, **110,892 net**.
- `OKPadV2Factory.registerAndInitializePool`: 483,379 gas (anti-snipe Off), 483,577 gas (Medium20s, 1 exempt wallet). V2 is not deployed on mainnet.
- V2 swap hook overhead: 130,801 gas on the first buy after anti-snipe decay, **62,401 gas on later buys**, 130,812 gas on the first sell, 131,473 gas on a buy during the 20s anti-snipe window.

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
