> **Draft / Not Deployed:** OKPad V2 (Uniswap V4 hooks) is not deployed on X Layer Mainnet. The live site uses V1.6. V1.5 remains only for tokens already launched on it. See [Overview](../overview.md) and [Contracts](../contracts.md).

# OKPad V2 Architecture — Native Uniswap V4 Hooks on X Layer (196)

OKPad V2 extends the protocol to native **Uniswap V4 Hooks** on X Layer Mainnet (`chainId: 196`) while keeping all existing V1 contracts untouched and reusing the live `FeeRouter` and `HolderDividendFactory` infrastructure.

## Verified X Layer Mainnet (196) Infrastructure

| Component | Address |
|---|---|
| Uniswap V4 `PoolManager` | `0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32` |
| Uniswap V4 `PositionManager` | `0xcF1EAFC6928dC385A342E7C6491d371d2871458b` |
| Uniswap V4 `V4Quoter` | `0x8928074CA1b241D8Ec02815881c1Af11E8bC5219` |
| Uniswap V4 `StateView` | `0x76Fd297e2D437cd7f76d50F01AfE6160f86e9990` |
| Uniswap V4 `UniversalRouter` | `0xDa00aE15d3A71466517129255255db7c0c0956d3` |
| OKPad V1.5 `FeeRouter` | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` |
| OKPad V1.5 `HolderDividendFactory` | `0x874383527c3d2a4284F0CeC661631B8ef2452661` |

## Contract Layout (`contracts/src/v2/`)

- `interfaces/IV4PoolManagerMinimal.sol` — Self-contained Uniswap V4 types (`PoolKey`, `SwapParams`, `BalanceDelta`, `BeforeSwapDelta`, `IHooks`, `IPoolManager`) and hook permission flag helpers matching the live X Layer `196` `PoolManager`.
- `interfaces/IOKPadV2Hook.sol` & `interfaces/IOKPadV2Factory.sol` — External surfaces for V2 hook and factory integration.
- `OKPadV2Hook.sol` — Core Uniswap V4 launchpad hook with permission bitmask `0x22C0` (`BEFORE_INITIALIZE | BEFORE_REMOVE_LIQUIDITY | BEFORE_SWAP | AFTER_SWAP`).
- `OKPadV2Factory.sol` — Pool registration & initialization factory, binary Holder Dividends wiring, `editableProfile` immutability control, partner fee routing, and deterministic CREATE2 hook salt helpers.
- `contracts/script/DeployOKPadV2.s.sol` — CREATE2 deployment script targeting live X Layer `196` addresses.

## Protocol Mechanics

### 1. Permanent LP Lock
`OKPadV2Hook.beforeRemoveLiquidity` is gated by `onlyPoolManager` and unconditionally reverts with `PermanentLpLock()`, enforcing permanent liquidity lock natively at the Uniswap V4 hook layer.

### 2. Selectable Anti-Snipe Linear Decay
Creators select one of four immutable modes at pool registration:
- `AntiSnipeMode.Off` — Constant `baseFeePips` from block 0.
- `AntiSnipeMode.Fast3s` — Linear decay from `launchFeePips` to `baseFeePips` over `3s`.
- `AntiSnipeMode.Medium20s` — Linear decay over `20s`.
- `AntiSnipeMode.Slow60s` — Linear decay over `60s`.

`beforeSwap` returns `effectiveFee | OVERRIDE_FEE_FLAG` so Uniswap V4 `PoolManager` applies the dynamic LP fee directly inside the swap.

### 3. 32-Wallet Snipe-Exempt List
Each pool may register up to `MAX_EXEMPT_WALLETS = 32` immutable exempt addresses at launch. Exempt wallets receive `baseFeePips` immediately and bypass the launch-window Anti-MEV throttle.

### 4. Modular Hook Toggles
Configured immutably at launch via `HookModules` / `moduleFlags`:
- **Anti-MEV (`MODULE_ANTI_MEV`):** Enforces same-block per-trader swap throttling and a single-swap BPS cap during the launch window.
- **Auto-Burn (`MODULE_AUTO_BURN`):** Earmarks `autoBurnBps` of collected fees for permanent burn to `0x000000000000000000000000000000000000dEaD`.
- **Deepen-LP (`MODULE_DEEPEN_LP`):** Earmarks `deepenLpBps` of collected fees for deepening pool liquidity. Combined module allocation is capped at `<= 5,000 bps` (50%).

### 5. Split Buy / Sell Tax
Independent `buyTaxBps` and `sellTaxBps` configured immutably per pool, each strictly capped at `<= 500 bps` (5%).

### 6. 70 / 10 / 20 Fee Accounting, Partner Split & Binary Holder Dividends
Distributable fees after modular allocations split strictly **70% creator / 10% treasury / 20% buyback**:
- **Binary Holder Dividends:** Creators choose either `holderDividendsEnabled = false` (keep 100% of the 70% creator share) or `holderDividendsEnabled = true` (route 100% of the 70% creator share to the token's deterministic `HolderDividendPool` via `HolderDividendFactory.ensurePool`). No partial splits. V2 calls `ensurePool` through `ILegacyHolderDividendFactory`; the V1.5 `HolderDividendFactory` does not implement `ensurePool`, so V2 needs a legacy dividend factory or an update before it can use V1.5 pools.
- **Launchpad-of-Launchpads Partner Fee:** Optional `partnerFeeRecipient` + `partnerFeeBps` (`<= 500 bps`, carved cleanly out of the 10% treasury share while preserving 70% creator and 20% buyback intact).

### 7. Editable Profile Toggle
`OKPadV2Factory` stores `editableProfile` immutably at launch:
- `true`: Only the pool creator may update `metadataURI`.
- `false`: `metadataURI` is permanently immutable (`ProfileImmutable()`).

## Verification

```bash
cd contracts
forge test --no-match-path "*Fork*" -vv
forge test --match-path "test/v2/OKPadV2Fork.t.sol" -vv
```
