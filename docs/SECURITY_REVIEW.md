# OKPad Protocol Security Review & Threat Model

> **Audit status:** There has been **no independent third-party audit yet**. This document records internal security review and testing by the OKPad team.

> **Historical snapshot:** Descriptions of staking, `lastStakeBlock`, the 8-asset cap, and ownerless dividend contracts below describe earlier contracts, including V1.4.

> **Point-in-Time Snapshot:** This document records an earlier V2/edge-case review snapshot (`12` suites / `80` tests). For the current audit readiness report and verified v1.7.0 baseline (`237` non-fork Foundry tests across `28` suites + `32` X Layer fork tests across `9` suites + `239` JS/TS tests passed, `1` optional live CLI test skipped), see [`docs/AUDIT_READINESS_REPORT.md`](./AUDIT_READINESS_REPORT.md).

> **Internal Testing:** This document records OKPad's **internal security review, threat model, formal invariant matrix, and adversarial fuzz-hardening verification** across V1, Holder Dividends, and V2 Uniswap V4 Hooks. OKPad V2 is not deployed to X Layer Mainnet (`196`).

---

## 1. Scope & Deployment Boundaries

| Subsystem | Contracts | Mainnet `196` Status | Mutability / Admin Surface |
| --- | --- | --- | --- |
| **V1 Core** | `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, `LaunchpadToken`, `LaunchMath` | Deployed & verified | One-shot immutable wiring (`setWiring`, `setTaxRouter`, `setFactory`, `setAndLockMainToken`). Owner may only update `launchFeeOKB` and quote allowlist presets. No upgrade proxies, no pause switches, no LP withdrawal paths. |
| **Holder Dividends (V1 Add-on)** | `HolderDividendFactory`, `HolderDividendPool` | Deployed & verified | Fully permissionless, non-upgradeable EIP-1167 CREATE2 clones. Zero owner/admin functions on both factory and pools. Implementation contract locked in constructor. |
| **V2 Uniswap V4 Hooks** | `OKPadV2Hook`, `OKPadV2Factory` | Undeployed | Non-upgradeable hook + factory. One-shot `setFactory` lock. Per-pool rules (taxes, anti-snipe decay, exempt wallets, modules, `holderDividendsEnabled`, `editableProfile`) are immutable once registered. |

---

## 2. Threat Model & Trust Assumptions

### Actors & Trust Levels
- **Pool / Token Creators (Untrusted):** Can launch tokens, choose allowlisted quote pairs, configure immutable tax rates (`<= 500 bps`), toggle binary Holder Dividends, and (in V2) select anti-snipe decay modes, up to 32 exempt wallets, and modular toggles. Creators cannot alter taxes post-launch, withdraw LP, or divert holder dividends.
- **Traders & MEV Searchers (Adversarial):** May attempt flash-loan dividend sniping, same-block sandwiching, fee-on-transfer token deposits, crafted Uniswap V4 `hookData` payloads, reentrancy on native OKB claims, or dust-wei rounding griefing.
- **Protocol Owner (Minimally Trusted — V1 Only):** In V1, the owner is restricted to setting `launchFeeOKB`, managing the quote allowlist on `DirectLaunchFactory`, and executing the one-shot `setAndLockMainToken` lock on `FeeRouter`. The owner cannot seize user funds, modify LP locks, alter the 70/10/20 split, or freeze claims.
- **External Dependencies:** X Layer Mainnet (`196`) RPC/sequencer, Uniswap V3 core/periphery contracts (V1), and Uniswap V4 `PoolManager` (`0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32`) (V2).

### Explicit Non-Goals / Out-of-Scope Risks
- Market price volatility or rug-pull risk of creator-owned initial buys (tokens are standard fixed-supply ERC-20s with no mint/blacklist/freeze authority).
- Upstream bugs in X Layer L2 execution or Uniswap V3/V4 core contracts.

---

## 3. Contract-by-Contract Security Invariants & Mitigations

### 3.1 V1 Core (`DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `TaxRouter`, `LaunchpadToken`)
- **Fixed Supply & Zero Token Admin:** `LaunchpadToken` mints exactly `1,000,000,000 ether` once at construction with no mint, pause, blacklist, or transfer-tax hooks.
- **Permanent LP Lock:** `LpLocker` implements `onERC721Received` strictly for `positionManager` after `factoryLocked == true`, and exposes zero `transferFrom`, `decreaseLiquidity`, or `burn` functions. Every launched LP NFT remains permanently owned by `LpLocker`.
- **Exact 70/10/20 Fee Conservation:** In `FeeRouter`, `treasuryShare = (amount * 1000) / 10000`, `buybackShare = (amount * 2000) / 10000`, and `creatorShare = amount - treasuryShare - buybackShare`. Zero wei are lost or stranded at any dust or large amount.
- **Immutable Tax Cap:** `DirectLaunchFactory` enforces `extraTaxBps <= 500` (5.00%) at launch and never allows post-launch modification.
- **One-Shot Wiring & Reentrancy Protection:** `setWiring`, `setTaxRouter`, `LpLocker.setFactory`, and `setAndLockMainToken` are permanently one-shot. All native/ERC-20 claim and swap functions are protected by OpenZeppelin `ReentrancyGuard` and Checks-Effects-Interactions (CEI).

### 3.2 Holder Dividends (`HolderDividendFactory`, `HolderDividendPool`)
- **Zero-Grief Deterministic Deployment:** Clones are deployed via `Clones.cloneDeterministic` using `salt = bytes32(uint256(uint160(launchToken)))`, so the vault address is known before token launch and cannot be hijacked with arbitrary parameters.
- **Implementation Lock:** `HolderDividendPool` sets `_initialized = true` inside its constructor so the logic contract can never be initialized directly.
- **Flash-Loan & Sandwich Resistance:**
  - `stake()` calls `_syncAll()` and `_checkpointAll(msg.sender)` **before** crediting stake, preventing incoming stakers from capturing already-accrued fees.
  - `unstake()` enforces `block.number > lastStakeBlock[msg.sender]` (`SameBlockUnstake`), blocking single-transaction flash-loan stake/claim/unstake attacks.
- **Balance-Delta Staking & Dust Rollover:** `stake()` credits `balanceAfter - balanceBefore`. Reward distribution uses `1e27` accumulator precision (`ACC_PRECISION`) with `Math.Rounding.Ceil` subtraction on `undistributed`, ensuring zero insolvency and preserving sub-wei remainders for subsequent syncs.
- **Bounded Asset Loops:** Tracked reward assets are capped at `MAX_REWARD_ASSETS = 8` and restricted to native OKB plus allowlisted launch quotes, preventing unbounded-loop gas DoS.

### 3.3 V2 Uniswap V4 Hooks (`OKPadV2Hook`, `OKPadV2Factory`)
- **Callback Access Control:** `beforeInitialize`, `beforeRemoveLiquidity`, `beforeSwap`, and `afterSwap` enforce `onlyPoolManager`. `registerPool` enforces `onlyFactory`. `setFactory` is `onlyDeployer` and permanently one-shot (`factoryLocked`).
- **Permanent LP Lock:** `beforeRemoveLiquidity` unconditionally reverts with `PermanentLpLock()`.
- **Bounded Launch Parameters:** `buyTaxBps <= 500`, `sellTaxBps <= 500`, `exemptWallets.length <= 32` (rejecting `address(0)`), `baseFeePips <= 100_000`, `launchFeePips <= 500_000`, `partnerFeeBps <= 500` (carved strictly from the 10% treasury share), and `autoBurnBps + deepenLpBps <= 5_000`.
- **Monotonic Anti-Snipe Decay:** Effective fee decays linearly from `launchFeePips` to `baseFeePips` across `3s` / `20s` / `60s` and is bounded strictly within `[baseFeePips, launchFeePips]`.
- **Exact 6-Bucket Fee Conservation:** `creator + treasury + partner + buyback + autoBurn + deepenLp == totalFee` to the exact wei across all module and partner configurations.
- **Immutable vs. Editable Profile Flag:** `OKPadV2Factory.updateMetadataURI` reverts with `ProfileImmutable()` when `editableProfile == false` and enforces `msg.sender == rec.creator` when `true`.

---

## 4. Issues Identified & Remediated in Undeployed V2

During this internal review of undeployed `contracts/src/v2/OKPadV2Hook.sol`, three real vulnerabilities were identified, fixed, and locked down with dedicated regression and fuzz tests in `contracts/test/OKPadSecurityEdgeCases.t.sol`:

| ID | Severity | Location | Vulnerability Summary | Remediation |
| --- | --- | --- | --- | --- |
| **V2-01** | **High** | `OKPadV2Hook._resolveTrader` | Decoded an arbitrary 32-byte address from caller-controlled `hookData` and trusted it over `sender`. An attacker could pass `abi.encode(exemptWallet)` to bypass both Anti-Snipe launch fees and Anti-MEV throttling/max-swap caps, or pass `abi.encode(victim)` to burn the victim's `_lastSwapBlock` and DoS their swap in that block. | Removed untrusted `hookData` decoding; `_resolveTrader` strictly attributes swaps to the `PoolManager`-authenticated `sender`. Verified by `test_V2_HookDataSpoofingBlocked_CannotBypassAntiSnipeOrAntiMev` and `test_V2_HookDataSpoofingBlocked_CannotGriefVictimThrottle`. |
| **V2-02** | **Medium** | `OKPadV2Hook.depositAndAccrueFee` | Credited all 5 claimable buckets and executed `DEAD_ADDRESS` auto-burn using the nominal `amount` argument instead of the actual tokens received. Any fee-on-transfer or deflationary ERC-20 caused contract insolvency where final claimants could not withdraw. | Switched to balance-delta accounting (`received = balanceAfter - balanceBefore`, reverting on `received == 0`) before running `_accrueFeeAccounting`. Verified by 512-run fuzz test `testFuzz_V2_FeeOnTransferTokenInsolvencyPrevented`. |
| **V2-03** | **Medium** | `OKPadV2Hook.claimCreatorFees` | Restricted claims strictly to `cfg.feeRecipient` or `cfg.creator`. When `holderDividendsEnabled == true`, `cfg.feeRecipient` is an immutable `HolderDividendPool` clone (which cannot call `OKPadV2Hook.claimCreatorFees`), allowing an inactive or malicious creator to permanently trap holder dividends in the hook. | Allowed permissionless settlement of `claimCreatorFees` when `cfg.holderDividendsEnabled == true`, transferring strictly to `cfg.feeRecipient` (`HolderDividendPool`), while keeping creator/recipient access control when disabled. Verified by `test_V2_HolderDividendsClaimCreatorFees_PermissionlessSettlement`. |

*(No deployed V1 or HolderDividend contract source files were modified.)*

---

## 5. Reproducible Verification & Fuzz Coverage

### Command
```bash
cd contracts
forge test --no-match-path "*Fork*" --fuzz-runs 512
```

### Verified Results
- **Total Suites:** `12` test suites passed, `0` failed, `0` skipped
- **Total Tests:** `80` tests passed (`62` existing + `18` new adversarial edge-case & fuzz tests in `contracts/test/OKPadSecurityEdgeCases.t.sol`)
- **Extended Fuzz Runs:** `512` runs per stateless fuzz test across V1 dust conservation, Holder Dividends dust/solvency conservation, V2 fee-on-transfer solvency, and V2 6-bucket dust conservation
- **Stateful Invariant Suites:** `4` suites × `128` runs × `64` call depth = **`32,768` randomized protocol calls** with **`0` invariant failures and `0` reverts**:
  - `FeeRouterInvariantTest` (2 invariants, 8,192 calls)
  - `OKPadInvariantTest` (4 invariants, 8,192 calls)
  - `OKPadHolderDividendsInvariantTest` (3 invariants, 8,192 calls)
  - `OKPadV2InvariantTest` (3 invariants, 8,192 calls)

### Pre-Mainnet V2 Checklist
2. Verify hook deployment salt and permissions flags against live X Layer Mainnet (`196`) Uniswap V4 `PoolManager` (`0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32`).
3. Publish verified source code on X Layer block explorer and tag the V2 release.
