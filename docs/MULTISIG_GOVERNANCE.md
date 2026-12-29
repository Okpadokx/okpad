# OKPad Multisig & Timelock Governance Runbook (X Layer Mainnet `196`)

This document defines the recommended Safe `{Wallet}` multisig + OpenZeppelin `TimelockController` architecture for OKPad V1.5 on X Layer Mainnet (Chain ID `196`), catalogs every privileged function across the 7 deployed V1.5 contracts, and provides exact `cast` verification and ownership-transfer commands.

---

## 1. Current Ownership Posture (V1.5 Live Baseline)

- **Network:** X Layer Mainnet (Chain ID `196`, RPC `https://rpc.xlayer.tech`)
- **Current Deployer / Owner EOA:** `0xf9CA8656f11e9F867363fD42A737C6837244bA1A`
- **Immutable Platform Treasury:** `0x3679a78B588e75877017875Da74ea62ea966239A` (hardcoded `immutable` in `FeeRouter`; cannot be changed by `owner`)

Of the **7** deployed V1.5 core contracts, **5** have an owner (`DirectLaunchFactory`, `FeeRouter`, and `LpLocker` use single-step `Ownable`; `LaunchpadTokenDeployer` uses `Ownable`; `HolderDividendFactory` uses `Ownable2Step`) and **2** are ownerless and immutable (`TaxRouter` and the `HolderDividendPool` implementation):

| Contract | Address (Chain `196`) | Ownable? | Active Privileged Surface |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529` | **Yes** (`Ownable`) | `setLaunchFeeOKB`, `setQuote`, `transferOwnership`, `renounceOwnership` |
| `FeeRouter` | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` | **Yes** (`Ownable`) | `setAndLockMainToken` (one-shot; `wiringLocked == true`, `taxRouterLocked == true`), `setBuybackExecutor` (V1.4 only), `transferOwnership`, `renounceOwnership` |
| `LpLocker` | `0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060` | **Yes** (`Ownable`) | **None active** (`factoryLocked == true`; only `transferOwnership` / `renounceOwnership` remain) |
| `TaxRouter` | `0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621` | **No** | None — 100% immutable |
| `HolderDividendFactory` | `0x874383527c3d2a4284F0CeC661631B8ef2452661` | **Yes** (`Ownable2Step`) | One-shot `setTaxRouter` |
| `LaunchpadTokenDeployer` | `0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189` | **Yes** (`Ownable`) | One-shot `setFactory` (`factoryLocked`) |
| `HolderDividendPool` (impl) | `0xFA7d22B5df7Da9250552715D381dcBd3F4710a33` | **No** | None — 100% immutable (implementation locked in constructor) |

> **Note on undeployed contracts:** `ReferralVault` (`contracts/src/ReferralVault.sol`, not deployed in V1.5) already uses `Ownable2Step` with `setReferralBps` and `setAuthorizedRouter`. If deployed in a future release, deploy it directly with the Safe/Timelock as `initialOwner`.

---

## 2. Complete Privileged Function Matrix (All 7 V1.5 Contracts)

### 2.1 Permanently Locked or Immutable (Cannot Be Changed by Any Key)

| Contract | Property / Function | Status on Mainnet `196` | Blast Radius if Owner Key Compromised |
| --- | --- | --- | --- |
| `LpLocker` | LP NFT custody (no withdraw / rescue / decreaseLiquidity / transfer) | **Permanently immutable** | **Zero** — locked LP NFTs can never be extracted |
| `LpLocker` | `setFactory(address)` | **Locked** (`factoryLocked == true`) | **Zero** — reverts with `FactoryAlreadyLocked()` |
| `FeeRouter` | `setWiring(address, address)` | **Locked** (`wiringLocked == true`) | **Zero** — reverts with `WiringAlreadyLocked()` |
| `FeeRouter` | `setTaxRouter(address)` | **Locked** (`taxRouterLocked == true`) | **Zero** — reverts with `TaxRouterAlreadyLocked()` |
| `FeeRouter` | 70/10/20 fee split & `platformTreasury` | **Hardcoded `immutable` / constants** | **Zero** — owner cannot alter the split or redirect treasury or creator fees |
| `LaunchpadToken` | Supply (`1,000,000,000`), transfers, no mint/pause/blacklist | **Permanently immutable** | **Zero** — tokens are freely transferable ERC-20s |
| `TaxRouter` | Extra launch tax cap (`<= 500` bps) & per-token tax | **Permanently immutable** | **Zero** — no owner functions exist |
| `DirectLaunchFactory` | `setDividendFactory(address)` | **Locked** (`dividendFactoryLocked == true`, set to `0x874383527c3d2a4284F0CeC661631B8ef2452661`) | **Zero** — reverts with `DividendFactoryAlreadySet()` |
| `HolderDividendFactory` / `HolderDividendPool` | 100% binary creator-share routing, same-block unstake guard | **Permanently immutable** | **Zero** — no owner functions exist |

### 2.2 Active Governable Functions (Require Multisig + Timelock Protection)

| Contract | Function | Scope & Impact | Risk Without Multisig + Timelock |
| --- | --- | --- | --- |
| `DirectLaunchFactory` | `setLaunchFeeOKB(uint256)` | Changes flat OKB launch fee for **future** launches (currently `0.01 OKB`, uncapped on-chain). | A compromised EOA could set an extreme fee to DoS new launches. Does not affect existing tokens or pools. |
| `DirectLaunchFactory` | `setQuote(address, bool, uint8, uint256, uint256, uint256)` | Adds, updates presets for, or disables quote assets for **future** launches. | A compromised EOA could disable legitimate quotes or allowlist a malicious fee-on-transfer/rebasing ERC-20 quote. |
| `FeeRouter` | `setAndLockMainToken(address)` | **One-shot** lock setting the buyback-and-burn target token (`mainToken`). Permanently irreversible once called. | A compromised EOA could permanently lock the 20% buyback-and-burn stream to an unintended WOKB launch token. |
| `FeeRouter` | `setBuybackExecutor(address)` (V1.4 only; removed in V1.5) | Rotates the only address allowed to run `executeBuybackAndBurn` / `executeBuybackAndBurnQuote` (currently the deployer). | A compromised EOA could point buybacks at an address it controls; buybacks still only buy and burn the locked main token. |
| `DirectLaunchFactory`, `FeeRouter`, `LpLocker` | `transferOwnership(address)` / `renounceOwnership()` | Single-step `Ownable` ownership transfer. | A typo in the target address permanently bricks governance (never use `transferOwnership` without verifying target code and Safe signers first). |

---

## 2a. V1.5 owner contracts

This runbook is written for V1.4. Before it is used for V1.5, account for these V1.5 differences:

| Contract | Function | V1.5 status | Notes |
| --- | --- | --- | --- |
| `LaunchpadTokenDeployer` (new in V1.5) | `setFactory(address)` | Owner-only, one-shot (`factoryLocked`) | Set during deployment; cannot be changed afterwards |
| `HolderDividendFactory` (V1.5) | `setTaxRouter(address)` | Owner-only, one-shot (`Ownable2Step`) | Must be called before any dividend pool is deployed; pools deployed afterwards exclude `TaxRouter` |
| `DirectLaunchFactory` | `setDividendFactory(address)` | Owner-only, one-shot | Set during the V1.5 deployment |
| `HolderDividendPool` (V1.5 clones) | none | No owner | `setExcludedContract` and `excludeV3Pool` always revert `ExclusionManagementDisabled()` |
| `FeeRouter` | `claimTreasuryFees()` / `claimTreasuryFeesQuote(address)` | Permissionless | Anyone, including the owner, can trigger a sweep; funds always go to the immutable `platformTreasury` |

The V1.5 `FeeRouter` has no `setBuybackExecutor`. Its owner can change the buyback schedule, caller reward, price guard, and quote conversion routes within fixed on-chain bounds. `DeployMainnet.s.sol` calls the one-shot `lockQuoteConversionRoutes()`, after which configured route pools cannot be changed; the owner can pause or resume routes and adjust their bounded deviation and clip amounts, and adding a route for an unconfigured quote needs a proposal, a 48-hour public delay, and execution; see the access-control matrix in [`CONTRACTS.md`](./CONTRACTS.md).

## 3. Recommended Governance Architecture on X Layer `196`

### Tier 1 — Immediate Hardening (Safe `{Wallet}` Multisig)

1. Deploy a **Safe `{Wallet}`** multisig on X Layer Mainnet (`196`):
   - **Launch phase:** **2-of-3** threshold across geographically separated hardware wallets (Ledger / Trezor / GridPlus; zero hot-wallet signers).
   - **Growth / High-TVL phase:** Upgrade to **3-of-5** hardware signers.
2. Verify the Safe address has bytecode on X Layer `196` and execute a **test 0-OKB self-transaction** signed by the threshold before transferring any contract ownership.

### Tier 2 — Production Standard (Safe + OpenZeppelin `TimelockController`)

Deploy OpenZeppelin `TimelockController` (v5.x) on X Layer `196` with:
- **`minDelay`:** `86400` seconds (**24 hours**) for standard parameter updates, or `172800` seconds (**48 hours**) once TVL scales.
- **`PROPOSER_ROLE`:** Safe multisig address ONLY.
- **`CANCELLER_ROLE`:** Safe multisig address ONLY (allows aborting a mistakenly queued tx during the delay window).
- **`EXECUTOR_ROLE`:** `address(0)` (permissionless execution once the delay has elapsed) OR Safe multisig address.
- **`DEFAULT_ADMIN_ROLE`:** Renounced (`admin = address(0)`) at deployment so the timelock is strictly self-administered via queued proposals.

### Ownership Target Mapping

| Contract | Recommended Owner | Rationale |
| --- | --- | --- |
| `DirectLaunchFactory` | `TimelockController` (proposed by Safe) | Gives creators and integrators a 24–48h public notice window before any `setLaunchFeeOKB` or `setQuote` change takes effect. |
| `FeeRouter` | `TimelockController` (proposed by Safe) | Protects the irreversible one-shot `setAndLockMainToken` behind both multisig consensus and a 24–48h public verification window. Once `mainTokenLocked == true`, `FeeRouter` has zero remaining active admin functions. |
| `LpLocker` | Safe multisig (or `renounceOwnership()`) | `factoryLocked` is already `true` on Mainnet `196`; no privileged functions remain active. Transferring to the Safe (or renouncing) eliminates any lingering EOA association. |

---

## 4. Exact Verification & Ownership Transfer Runbook (`cast`)

Set environment variables (never commit private keys or shell history):

```bash
export RPC_URL="https://rpc.xlayer.tech"
export FACTORY="0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529"
export FEE_ROUTER="0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a"
export LP_LOCKER="0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060"
export TARGET_OWNER="<SAFE_OR_TIMELOCK_ADDRESS>"
```

### Step 1 — Pre-Transfer On-Chain Verification (Read-Only)

Confirm current owners, permanent locks, and that `TARGET_OWNER` is a deployed contract (non-empty bytecode):

```bash
# 1. Verify TARGET_OWNER has deployed contract bytecode (MUST NOT be "0x")
cast code "$TARGET_OWNER" --rpc-url "$RPC_URL" | head -c 66 && echo ""

# 2. Check current owners on the Ownable V1.5 contracts
cast call "$FACTORY"    "owner()(address)" --rpc-url "$RPC_URL"
cast call "$FEE_ROUTER" "owner()(address)" --rpc-url "$RPC_URL"
cast call "$LP_LOCKER"  "owner()(address)" --rpc-url "$RPC_URL"

# 3. Verify one-shot wiring locks are already permanently true
cast call "$FEE_ROUTER" "wiringLocked()(bool)"    --rpc-url "$RPC_URL"
cast call "$FEE_ROUTER" "taxRouterLocked()(bool)" --rpc-url "$RPC_URL"
cast call "$FEE_ROUTER" "mainTokenLocked()(bool)" --rpc-url "$RPC_URL"
cast call "$LP_LOCKER"  "factoryLocked()(bool)"   --rpc-url "$RPC_URL"
```

Expected outputs before transfer:
- `owner()` on all 3 contracts: `0xf9CA8656f11e9F867363fD42A737C6837244bA1A`
- `wiringLocked()`: `true`
- `taxRouterLocked()`: `true`
- `factoryLocked()`: `true`
- `mainTokenLocked()`: `false` (until `setAndLockMainToken` is executed)

### Step 2 — Dry-Run Simulation Before Broadcasting

Because V1.4 uses single-step `Ownable.transferOwnership`, **always simulate first** and double-check the checksummed `TARGET_OWNER` address on every hardware signer screen:

```bash
cast call "$FACTORY"    "transferOwnership(address)" "$TARGET_OWNER" --from 0xf9CA8656f11e9F867363fD42A737C6837244bA1A --rpc-url "$RPC_URL"
cast call "$FEE_ROUTER" "transferOwnership(address)" "$TARGET_OWNER" --from 0xf9CA8656f11e9F867363fD42A737C6837244bA1A --rpc-url "$RPC_URL"
cast call "$LP_LOCKER"  "transferOwnership(address)" "$TARGET_OWNER" --from 0xf9CA8656f11e9F867363fD42A737C6837244bA1A --rpc-url "$RPC_URL"
```

### Step 3 — Execute Ownership Transfers

Broadcast from the current owner EOA (using a hardware wallet flag such as `--ledger` or `--trezor` rather than a plaintext key):

```bash
cast send "$FACTORY"    "transferOwnership(address)" "$TARGET_OWNER" --rpc-url "$RPC_URL" --ledger
cast send "$FEE_ROUTER" "transferOwnership(address)" "$TARGET_OWNER" --rpc-url "$RPC_URL" --ledger
cast send "$LP_LOCKER"  "transferOwnership(address)" "$TARGET_OWNER" --rpc-url "$RPC_URL" --ledger
```

### Step 4 — Post-Transfer Verification

```bash
cast call "$FACTORY"    "owner()(address)" --rpc-url "$RPC_URL"
cast call "$FEE_ROUTER" "owner()(address)" --rpc-url "$RPC_URL"
cast call "$LP_LOCKER"  "owner()(address)" --rpc-url "$RPC_URL"
```

All three calls MUST return `$TARGET_OWNER`.

### Step 5 — Verify End-to-End Governance Execution

Queue and execute a benign no-op proposal (e.g., `setLaunchFeeOKB(10000000000000000)`, keeping the existing `0.01 OKB` fee) through the Safe -> `TimelockController` flow to prove end-to-end signing, delay, and execution work before relying on it for production changes.

---

## 5. Emergency & Operational Procedures

- **Cannot pause or freeze user funds:** By design, OKPad has no pause switch, no admin token blacklist, and no LP unlock. Traders, creators, and holders can always trade and claim fees, and stakers on legacy V1.4 pools can also unstake, regardless of governance availability.
- **Bad quote asset listed:** If an allowlisted ERC-20 quote develops an upstream issue (depeg, bridge halt, or token migration), queue `DirectLaunchFactory.setQuote(quote, false, decimals, preset0, preset1, preset2)` to halt **new** launches against that quote while leaving existing pools unaffected.
- **Main token lock discipline:** Before queueing `FeeRouter.setAndLockMainToken(mainToken)`, verify on-chain that:
  1. `factory.isLaunchToken(mainToken) == true`
  2. `factory.quoteOf(mainToken) == 0xe538905cf8410324e03A5A23C1c177a474D59b2b` (WOKB) — enforced on-chain by the live V1.5 `FeeRouter.setAndLockMainToken`, which reverts `QuoteMismatch()` if the token is not WOKB-quoted (`contracts/src/FeeRouter.sol`). Checking it before queueing the call is still recommended as a pre-flight confirmation.
  3. The WOKB/mainToken Uniswap V3 pool has active liquidity so buyback calls succeed (V1.4: executor-only `executeBuybackAndBurn`; V1.5: permissionless `pokeBuyback()`).
