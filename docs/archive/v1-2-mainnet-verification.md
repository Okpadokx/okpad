> **Superseded:** This document records the superseded V1.2 deployment. The live site uses V1.6. V1.5 remains only for tokens already launched on it. Current addresses are in [Contracts](../contracts.md). The V1.5 record is [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md).

# OKPad V1.2 Live X Layer Mainnet (196) Verification & Security QA Report

> **Historical:** This report covers the V1.2 deployment, which has been superseded by later deployments. V1.4 and V1.5 are also superseded for new launches. The live site uses V1.6. V1.5 remains only for tokens already launched on it. See [Contracts](../contracts.md) for the current addresses and [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md) for the V1.5 record.

**Date:** December 28, 2026  
**Network:** X Layer Mainnet (`chainId: 196`, RPC `https://rpc.xlayer.tech`)  
**Source Base:** `45cb298` (includes PR #77 contract hardening fixes) — verified 6/6 `exact_match` on Sourcify v2 with byte-for-byte parity against `contracts/src/`

This report documents the live deployment of OKPad V1.2 on X Layer Mainnet (`196`), automated Sourcify v2 source-parity verification, 21/21 confirmed live end-to-end transactions, live-address Mainnet `196` fork proofs (including `xBTC` launches in both token orderings and 8 adversarial / PR #77 security checks), and Explore feed visibility.

---

## 1. Deployed vs. Undeployed Contracts

### Live Deployed OKPad V1.2 Contracts (X Layer Mainnet `196`)

Deployed from `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` across blocks `79,743,789`–`79,744,089` (36 transactions, total gas `17,929,939`, total fee `0.000358598797929939 OKB`). Treasury: `0x3679a78B588e75877017875Da74ea62ea966239A`. `mainToken`: unset (`0x0000...0000`, `mainTokenLocked: false`).

| Contract | Address | Deploy Tx Hash | Block | Sourcify v2 |
| --- | --- | --- | ---: | --- |
| `FeeRouter` | `0x14489bc7eD406bb64C21632Fb2A8B0c29C581eF1` | `0x0c057299da028c4b0c0c2759c166130bd3d6157592068e86fe1a116426421b35` | 79,743,789 | `exact_match` (4/4 `src/` files match) |
| `LpLocker` | `0x2b04be3aD0A6Fef5fEa96F23490d693c3D68529c` | `0xfa020c781e113d78e4907dd8fe798c38163bda5cc2ef3cd5c5dbb3409b8f6216` | 79,743,792 | `exact_match` (5/5 `src/` files match) |
| `DirectLaunchFactory` | `0x9f86EE6bFb1A2b2f987e50b1278beD04ABc6571B` | `0x040b51e549a5c9a39e17921e4e5ce477d0cb2b3a71ab4967db9435c507e3a6ba` | 79,743,794 | `exact_match` (7/7 `src/` files match) |
| `TaxRouter` | `0x67F693f774667ee555c088ED2aa28C46Cb969bA5` | `0x095e0fe43ed92c22348569fb9dd12085657d9785d86d5da45ce43bb6221d4204` | 79,743,795 | `exact_match` (4/4 `src/` files match) |
| `HolderDividendFactory` | `0x4631D63bd7eF9bfcc6d51d03807f5cC173C53b74` | `0x4103e439fb754128744851f9a17a684513d5f4832c6705a487365ce27252f1a2` | 79,744,089 | `exact_match` (4/4 `src/` files match) |
| `HolderDividendPool` (impl) | `0xD1Cdd33d78a774E97CdcE0a223D343001DD3E558` | *(deployed internally by `HolderDividendFactory`)* | 79,744,089 | `exact_match` (3/3 `src/` files match) |

**Wiring Transactions (all confirmed `0x1`):**
- `LpLocker.setFactory(DirectLaunchFactory)`: `0xd5cb9515a356072b3f30fa770945297497407e8b3c2356085d52b2e5f1e3e879` (block `79,743,798`, `factoryLocked == true`)
- `FeeRouter.setWiring(DirectLaunchFactory, LpLocker)`: `0x349f3cf088a16fbd05e88fd4b0692e621ef7013f82ff2806c276267eef736e07` (block `79,743,801`, `wiringLocked == true`)
- `FeeRouter.setTaxRouter(TaxRouter)`: `0x857330a4832907e615dae8bc7ffa6af36e4fb4fce77c8b3b28979b006b9a9b6d` (block `79,743,803`, `taxRouterLocked == true`)
- 28 ERC-20 `DirectLaunchFactory.setQuote(...)` calls (+ WOKB in constructor = **29** allowed liquid quote pairs; `wHOODx`, `wCOINx`, `wAMZNx` remain excluded). Full 36-transaction manifest in [`deployments/xlayer-196.json`](../../deployments/xlayer-196.json).

### Undeployed / Reference-Only Contracts in Repository

The following contracts exist in `contracts/src/` for Foundry testing and future architecture work and are **not deployed on X Layer Mainnet `196`**:
- `contracts/src/v2/OKPadV2Hook.sol`
- `contracts/src/v2/OKPadV2Factory.sol`
- `contracts/src/ReferralVault.sol`

### Automated Source-Parity Enforcement

[`scripts/verify-live-mainnet.mjs`](../../scripts/verify-live-mainnet.mjs) (also run in CI under `.github/workflows/security.yml`) fetches Sourcify v2 `stdJsonInput` for all 6 live V1.2 contracts, asserts `match === "exact_match"`, and compares every `src/*.sol` file byte-for-byte against `contracts/src/`. Any drift between deployed Mainnet bytecode/sources and the repository fails the check.

---

## 2. Live X Layer Mainnet (`196`) End-to-End Proofs (21/21 Transactions Confirmed)

Executed from deployer `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` across blocks `79,744,336`–`79,744,544`. Every transaction confirmed with `status: 0x1`.

### Part A — Standard WOKB-Quoted Launch, Swap, LP Lock, 70/10/20 Split & Creator Claim (`V12TEST`)

- **Token:** `0xE18e7D6b3f0B981Dc5640f6171a7f51915199320` (matched `predictToken` CREATE2 address)
- **Uniswap V3 1% Pool:** `0x1ad8C9A76d01b87208b506Bd73701648AD788A1e` (`slot0.observationCardinality == 16`, `observationCardinalityNext == 16` — confirming PR #77 live on Mainnet)
- **LP Position NFT:** `#98923`, permanently owned by `LpLocker` (`0x2b04be3aD0A6Fef5fEa96F23490d693c3D68529c`)

| Step | Tx Hash | Block | Gas Used |
| --- | --- | ---: | ---: |
| Launch `V12TEST` (`0.01 OKB` fee + `0.005 OKB` initial buy) | `0x146e084193d4974e56684ccc7b05ab57062c75dfd3cfc2271c2a0b8a26a7ea94` | 79,744,336 | 6,725,760 |
| Deposit `0.005 OKB` to WOKB | `0x495bf9dde0ff7c4bb8356feabafd223e36b6bcb5fd6bed11c4856b8540a33349` | 79,744,337 | 49,054 |
| Approve WOKB for `SwapRouter02` | `0x468487cce8239117e4982a974f5d99caef9b86ca5e66d5382e4956e43e4ea30d` | 79,744,340 | 46,085 |
| Buy `V12TEST` (`0.005 WOKB`) | `0x27e298346f3706a014fdfc2086a458349fb71328537d97d7784be71ebceab52b` | 79,744,342 | 101,406 |
| Approve 50% `V12TEST` for sell | `0x4590aa6f3af891cf91aed0e99326704f5bdd5013de654883a5f783f2912ad66c` | 79,744,345 | 46,005 |
| Sell 50% `V12TEST` -> WOKB | `0x60e5f261ce3400575d049498a692468c6765bd6aa68dbc491c93c5f174ee4706` | 79,744,348 | 141,926 |
| `LpLocker.collectFees(98923)` | `0x9b2ff187a73c4c346ba17bfbc9ee4f40de7a20cbb6aeb35e82ebafeffaa7a78c` | 79,744,492 | 542,988 |
| `FeeRouter.claimCreatorFees()` | `0xd7170363808f4f080b65afb67287522a2d4ceb46a3b026499ffffbbc0267cbd7` | 79,744,498 | 32,379 |

**Exact On-Chain 70/10/20 Fee-Split Proof (`V12TEST`):**
- `totalFeesCollected`: `149,005,075,498,023` wei
- `creatorFees` (70%): `104,303,552,848,617` wei -> claimed to `0` wei via `claimCreatorFees()`
- `treasuryFees` (10%): `14,900,507,549,802` wei
- `pendingBuybackOKB` (20%): `29,801,015,099,604` wei
- **Conservation check:** `104,303,552,848,617 + 14,900,507,549,802 + 29,801,015,099,604 = 149,005,075,498,023` (**0 wei dust**)

### Part B — Holder Dividends Launch, Stake, Fee Routing, Sync & Claim (`V12DIV`)

- **Token:** `0x3cB07Ddfd7356B0bD32341f3D44B5a3a43Ef54c8` (matched `predictToken`)
- **Uniswap V3 1% Pool:** `0x3df9EeC8FfE935a09dD73964B86CF197a075bE38` (LP NFT `#98932`, permanently locked in `LpLocker`)
- **`HolderDividendPool` (CREATE2 clone):** `0xEac7E04Cc0d0B74D3Ba7Fc1090f8827Ed94Db4f2` (matched `predictPool` before launch)

| Step | Tx Hash | Block | Gas Used |
| --- | --- | ---: | ---: |
| Launch `V12DIV` with `feeRecipient = HolderDividendPool` | `0xb8cfbb45de78b7a32df8810182587d8dd6c1480a68177ef1134cb25d79cf3282` | 79,744,504 | 6,657,288 |
| `HolderDividendFactory.deployPool(V12DIV)` | `0x66bf79086a48ba0966254d97a9fc1f2c4a390ddc84feae2cafd23dd30802822d` | 79,744,508 | 280,329 |
| Approve 50% `V12DIV` for staking | `0xd0afab48f88b98a78910eb740201c45191a5be81d0a797a7ca17f3dc83d28a38` | 79,744,512 | 46,005 |
| `HolderDividendPool.stake(...)` | `0x073271d51881ac87cf70f33b2c2c417616aa0da6644f20470a794239ac70b851` | 79,744,514 | 186,310 |
| Deposit `0.001 OKB` to WOKB | `0x8c1c50ae28adde117df56e5be64e40d87a4f446b8a51f26ba900d5c9a80e713e` | 79,744,517 | 31,954 |
| Approve WOKB for `SwapRouter02` | `0xc098002be75c2dddd304fa846116bbc8b676908c7d89b037c465b4c483c2cf13` | 79,744,519 | 46,085 |
| Buy `V12DIV` (`0.005 WOKB`) | `0x8d67f11ddfdb7a058d10263e9e4f985c27356eea5f7a1a4d398a33289210939c` | 79,744,523 | 101,247 |
| Approve 50% unstaked `V12DIV` for sell | `0x85de4939e1048461a9f22bf46d881046f2f2d3a2b8a8508435a966fea6fe66b0` | 79,744,527 | 46,005 |
| Sell 50% unstaked `V12DIV` -> WOKB | `0x1f5d6c80c1104a93bb19a86ba68125a60611e6e6d92f87e2ea22129a911920ea` | 79,744,530 | 107,766 |
| `LpLocker.collectFees(98932)` | `0xc14b018b6b99bf184bb334ac8735bf292d80320fbbadcde763c63828c364470f` | 79,744,532 | 409,010 |
| `HolderDividendPool.syncRewards()` | `0xbee096001ac0349b4a71148a2547095b444b14cd94621a87cb5015f1bfc26639` | 79,744,535 | 118,630 |
| `HolderDividendPool.claim()` | `0xa0852643c785c2eed7c0c1b63d1c885dfa7901918011361f80590d81e6aa4d8f` | 79,744,539 | 102,830 |
| Unwrap remaining WOKB to OKB | `0x5094d6eefd1688cbc0c4814cf152c8c06abaa47bd87b21a33bb531cb701c5602` | 79,744,544 | 34,465 |

**Exact On-Chain Holder Dividends Proof (`V12DIV`):**
- `FeeRouter.creatorFees(HolderDividendPool)` after `collectFees(98932)`: `105,483,116,007,292,366` wei (includes organic mainnet swap fees generated on the pool)
- `HolderDividendPool.pendingRewards(staker)` after `syncRewards()`: `105,483,116,007,292,365` wei (1 wei integer floor retained safely in pool)
- `HolderDividendPool.pendingRewards(staker)` after `claim()`: `0` wei
- Cumulative `FeeRouter` totals after both live launches: `totalFeesCollected = 150,839,170,800,201,401` wei, `treasuryFees = 15,083,917,080,020,139` wei (10%), `pendingBuybackOKB = 30,167,834,160,040,279` wei (20%).

---

## 3. Live-Address Mainnet `196` Fork Verification (`contracts/test/V1_2LiveForkVerification.t.sol`)

Executed directly against the 6 live V1.2 contracts via `forge test --match-path test/V1_2LiveForkVerification.t.sol --fork-url https://rpc.xlayer.tech -vv`:

| Test | Result | Verified Property |
| --- | --- | --- |
| `test_LiveV1_2_XbtcBothTokenOrderings` | PASS | Proves `xBTC` (8-decimal) launches succeed in BOTH token orderings (`token < xBTC` at `0x5725...B5b1` and `token > xBTC` at `0xed68...253E`, exercising the PR #77 `LaunchMath` Q128 overflow fix), with `observationCardinalityNext >= 16` and LP NFTs locked in `LpLocker` |
| `test_LiveV1_2_AdversarialSecurityAndPR77Guards` | PASS | Unauthorized `claimTreasuryFees` reverts `OnlyTreasury`; zero `claimCreatorFees` reverts `NothingToClaim`; direct OKB send to `FeeRouter` reverts `OnlyWokb`; neither attacker nor `LpLocker.owner()` can transfer LP NFT `#98923`; `FeeRouter.setAndLockMainToken` rejects non-WOKB token (`QuoteMismatch`); `setQuote` disable/re-enable does not duplicate `allowedQuotes`; reentrant fee recipient cannot drain extra OKB; `HolderDividendPool.syncRewardsToken(USDC)` dust griefing reverts `UnsupportedRewardAsset` |

---

## 4. Explore Feed Visibility

`V12TEST` and `V12DIV` were internal pre-launch end-to-end verification launches created to prove the live V1.2 contracts on X Layer Mainnet. To keep the public site free of test or spam tokens, both are filtered out of the default Explore feed, Leaderboard, Trade picker, and jump-search token list via `HIDDEN_EXPLORE_TOKENS` in [`web/lib/config.ts`](../../web/lib/config.ts).

Both tokens remain live on-chain and directly accessible via their token pages:
- `V12TEST`: [`https://okpad.family/token/0xE18e7D6b3f0B981Dc5640f6171a7f51915199320`](https://okpad.family/token/0xE18e7D6b3f0B981Dc5640f6171a7f51915199320)
- `V12DIV`: [`https://okpad.family/token/0x3cB07Ddfd7356B0bD32341f3D44B5a3a43Ef54c8`](https://okpad.family/token/0x3cB07Ddfd7356B0bD32341f3D44B5a3a43Ef54c8)
