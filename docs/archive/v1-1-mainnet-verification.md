> **Superseded:** This document records the superseded V1.1 deployment. The live site uses V1.6. V1.5 remains only for tokens already launched on it. Current addresses are in [Contracts](../contracts.md). The V1.5 record is [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md).

# OKPad V1.1 Live X Layer Mainnet (196) Verification & Security QA Report

> **Historical:** This report covers the V1.1 deployment, which has been superseded by later deployments. V1.4 and V1.5 are also superseded for new launches. The live site uses V1.6. V1.5 remains only for tokens already launched on it. See [Contracts](../contracts.md) for the current addresses and [V1.5 Mainnet Verification](../v1-5-mainnet-verification.md) for the V1.5 record.

**Date:** December 28, 2026  
**Network:** X Layer Mainnet (`chainId: 196`, RPC `https://rpc.xlayer.tech`)  
**Commit Base:** `68de6ed` (V1.1 deployment & Sourcify 6/6 `exact_match`)

This report documents the live on-chain end-to-end verification of the deployed OKPad V1.1 contract suite on X Layer Mainnet (`196`), the live-address Foundry fork verification suite, deep fuzz & stateful invariant stress testing (`1,500` fuzz runs per fuzz test + `128` invariant runs × `64` depth), and the defensive web/API security audit of `https://okpad.family`.

---

## 1. Live Deployed OKPad V1.1 Contracts (X Layer Mainnet 196)

| Contract | Address | Verification |
| --- | --- | --- |
| `DirectLaunchFactory` | `0x6312F9f362d13fc18b1CD38ADECf451175b55b74` | Sourcify `exact_match` |
| `FeeRouter` | `0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87` | Sourcify `exact_match` |
| `LpLocker` | `0xA4863CAFbD7B000920481DE217A37bF024D1AD30` | Sourcify `exact_match` |
| `TaxRouter` | `0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed` | Sourcify `exact_match` |
| `HolderDividendFactory` | `0x55E83fdbEc49Ed22a901C843b3c66f888568F91b` | Sourcify `exact_match` |
| `HolderDividendPool` (impl) | `0x0d640057570704Df3258E54C72049e12C2CACe59` | Sourcify `exact_match` |

---

## 2. Live X Layer Mainnet (196) End-to-End Proofs (21/21 Transactions Confirmed)

Executed from deployer `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` across blocks `79,735,158`–`79,735,232`. Every transaction confirmed with `status: 0x1`.

### Part A — Standard WOKB-Quoted Launch, Swap, LP Lock, 70/10/20 Split & Creator Claim (`V11TEST`)

- **Token:** `0x744fa9A12B62393Af0557af5CC71821B78Cd066a` (matched `predictToken` CREATE2 address)
- **Uniswap V3 1% Pool:** `0x53D60f23dF994fb46a6Be4795c395384384d0F4f`
- **LP Position NFT:** `#98820`, permanently owned by `LpLocker` (`0xA4863CAFbD7B000920481DE217A37bF024D1AD30`)

| Step | Tx Hash | Block | Gas Used |
| --- | --- | ---: | ---: |
| Launch `V11TEST` (`0.01 OKB` fee + `0.005 OKB` initial buy) | `0xe1fb3fc11c8c91b82f26a8b00b9908f74c80c352c7b3a2950c25ea23b36cad1b` | 79,735,158 | 6,456,640 |
| Deposit `0.005 OKB` to WOKB | `0x36e74207c26c4c4daf82128ac90b350ac7951aea8066970e868034cc75680727` | 79,735,162 | 49,054 |
| Approve WOKB for `SwapRouter02` | `0xf27e5a83b68ab7853f2e111baf249924cbd989f0a7586eb807df4e8aae806b1c` | 79,735,164 | 46,085 |
| Buy `V11TEST` (`0.005 WOKB`) | `0x876739ab3902679753f0033fce12a23817292e2484f16812c291d6187a0b25ac` | 79,735,166 | 99,367 |
| Approve `154,888.306... V11TEST` for sell | `0x550baf6696b92884e9775c5f619295bba02f9550f69a7a171ec45c52486ac366` | 79,735,170 | 46,005 |
| Sell 50% `V11TEST` -> WOKB | `0x0d107c25681c38e429698470f6cf71a5d7eb2ccbc4e7143b324f0d0dcf7b2c1e` | 79,735,174 | 139,926 |
| `LpLocker.collectFees(98820)` | `0xedda0c4eb83aa163310a13d1d4e3a8ce93faa5a99bfd6de8bb8fa73b09d499a5` | 79,735,177 | 538,637 |
| `FeeRouter.claimCreatorFees()` | `0x56a123d28ec4a0d3b324cd8ba6d6058c6d4d2cee4c5f90ce7aac476556f2c5de` | 79,735,182 | 32,379 |

**Exact On-Chain 70/10/20 Fee-Split Proof (`V11TEST`):**
- `totalFeesCollected`: `149,005,075,498,023` wei
- `creatorFees` (70%): `104,303,552,848,617` wei → claimed to `0` wei via `claimCreatorFees()`
- `treasuryFees` (10%): `14,900,507,549,802` wei
- `pendingBuybackOKB` (20%): `29,801,015,099,604` wei
- **Conservation check:** `104,303,552,848,617 + 14,900,507,549,802 + 29,801,015,099,604 = 149,005,075,498,023` (**0 wei dust**)

### Part B — Holder Dividends Enabled Launch, Stake, Fee Routing, Sync & Claim (`V11DIV`)

- **Token:** `0x10393dE19F9964a47C320EC6A208574e43611603` (matched `predictToken`)
- **Uniswap V3 1% Pool:** `0xeF9B3EF38401e31CCA5B0F429FB9a0e24ec3dCDE` (LP NFT `#98821`, locked in `LpLocker`)
- **`HolderDividendPool` (CREATE2 clone):** `0x2C3B6A0776714318BAC2fE4F5894a32E0C5FFC29` (matched `predictPool` before launch)

| Step | Tx Hash | Block | Gas Used |
| --- | --- | ---: | ---: |
| Launch `V11DIV` with `feeRecipient = HolderDividendPool` | `0x0d0421b15e32ccd0c8e8dd09add7bb8d1003239533ed5bd6e00a9e5b13aede3e` | 79,735,187 | 6,388,492 |
| `HolderDividendFactory.deployPool(V11DIV)` | `0xa09359bd533d061bc021e0a00618233611549152acaf4201fc84f8e13c8de374` | 79,735,190 | 280,311 |
| Approve `77,456.150... V11DIV` for staking | `0x82ba8191d102e0e75f7fbf788ea5cd077239ea5a06a49676eb521e9a459ad67c` | 79,735,194 | 46,005 |
| `HolderDividendPool.stake(77,456.150...)` | `0x80116e579bb282b41e9d919bc947545da9960d72736b9548fb268f7a2ba44b42` | 79,735,197 | 186,292 |
| Deposit `0.005 OKB` to WOKB | `0x0892beec1b8d2d7b5da5d3708d7780d8e931594f170aeb025e6cdefceb2404f0` | 79,735,201 | 31,954 |
| Approve WOKB for `SwapRouter02` | `0xe67587e767c47719b576f1ea1fcbd08100e5aecfb45079476390ed7d9742fa52` | 79,735,204 | 46,085 |
| Buy `V11DIV` (`0.005 WOKB`) | `0x764c30fa01eef3be42fc67aa555ea28424caa5940c652f7899e5644b1611da18` | 79,735,208 | 104,167 |
| Approve `V11DIV` for sell | `0x2f1722636b28ef3a78b025035c530952bb5c570569344ead07ecc7af8817f0a3` | 79,735,212 | 46,005 |
| Sell 50% unstaked `V11DIV` -> WOKB | `0x22e590ac6d561eeea9c1d2d8f664a680ddf9c12f7e2795a0ed3115380ce4c655` | 79,735,216 | 122,852 |
| `LpLocker.collectFees(98821)` | `0x2af9ed1791e8f013f7e6d234acc13b6a19fb4630bc4d599ad3ee3693f2d8945f` | 79,735,219 | 401,863 |
| `HolderDividendPool.syncRewards()` | `0x37bcabedb412c9e6ea32451e63fc861eb8b4a42645d4a6c4f8bc743454ed99f4` | 79,735,224 | 118,630 |
| `HolderDividendPool.claim()` | `0x02090404487f63deac76087b38fb71119e58230fcd7117d3c61fe2bcf50bbb07` | 79,735,227 | 102,830 |
| Unwrap remaining WOKB (`0.008577... OKB`) | `0xa9409a348eff279269374341599a7b9042c457552a6d57d410e1fae0c97cfef8` | 79,735,232 | 34,465 |

**Exact On-Chain Holder Dividends Proof (`V11DIV`):**
- `FeeRouter.creatorFees(HolderDividendPool)` after `collectFees(98821)`: `95,728,319,149,204` wei
- `HolderDividendPool.pendingRewards(staker)` after `syncRewards()`: `95,728,319,149,203` wei (1 wei integer floor retained safely in pool)
- `HolderDividendPool.pendingRewards(staker)` after `claim()`: `0` wei
- Cumulative `FeeRouter` totals after both live launches: `totalFeesCollected = 285,759,817,139,743` wei, `treasuryFees = 28,575,981,713,974` wei (10%), `pendingBuybackOKB = 57,151,963,427,948` wei (20%).

### Explore Feed Visibility

`V11TEST` and `V11DIV` were internal pre-launch end-to-end verification launches, created only to prove the live V1.1 contracts worked on Mainnet. To keep the public launchpad free of test or spam-looking entries, both are filtered out of the default Explore feed (including its live trade tape and token count), the Leaderboard (Top Markets, Top Creators, and Top Traders), and the jump-search token list on `https://okpad.family`. The filter is the `HIDDEN_EXPLORE_TOKENS` set in [`web/lib/config.ts`](../../web/lib/config.ts).

Nothing was removed on-chain. Both tokens remain live on X Layer Mainnet `196`, and their pages stay directly accessible for anyone checking these proofs:

- `V11TEST`: [`https://okpad.family/token/0x744fa9A12B62393Af0557af5CC71821B78Cd066a`](https://okpad.family/token/0x744fa9A12B62393Af0557af5CC71821B78Cd066a)
- `V11DIV`: [`https://okpad.family/token/0x10393dE19F9964a47C320EC6A208574e43611603`](https://okpad.family/token/0x10393dE19F9964a47C320EC6A208574e43611603)

The public `/api/snapshot` and `/api/token/<address>/market` endpoints still return both tokens, so integrations and [`scripts/verify-production.mjs`](../../scripts/verify-production.mjs) are unaffected. Pasting either full token address into jump search still opens its token page.

**Remaining traces removed in v1.5.3.** After v1.5.2, a few public surfaces still showed the verification tokens or numbers derived from them. v1.5.3 removes those too:

- **Explore footer:** The stats line read `0 Tokens · $0 24h Vol · 0.000286 OKB Fees`. The fee figure was the `FeeRouter` total `totalFeesCollected` (`285759817139743` wei), which came entirely from trades on `V11TEST` and `V11DIV`. The `OKB Fees` segment is removed, so the footer now reads `0 Tokens · $0 24h Vol`.
- **Explore trade tape:** The empty tape message "No on-chain trades in the current read window" is replaced with the plain "No trades yet. New buys and sells will show up here."
- **Trade tab:** The token picker listed `V11TEST` and `V11DIV`, and `V11TEST` was selected by default. The picker and the default selection now use only publicly listed tokens (`defaultPublicTradeToken`). With no public token launched, the Trade tab shows "No tokens" and "No token selected". The "Recent trades" list also drops trades on the verification tokens (`visibleExploreTape`).
- **Burn tab:** "Pending buyback" showed `0.000057 OKB`, the buyback share of fees from the two verification tokens (`FeeRouted` buyback shares `0.000029801015099604` OKB and `0.000027350948328344` OKB). While no publicly listed token exists, the pending balance can only have come from hidden tokens, so the tab shows `0 OKB` (`publicPendingBuybackOkb`). Once a public token exists, the tab shows the on-chain `pendingBuybackOKB` unchanged.
- **Earn tab:** "Your fee-earning tokens" no longer lists the verification tokens, and its count ignores them. The Claim creator fees and Collect pool fees buttons are unchanged and still cover every token the connected wallet created or receives fees for.
- **Leaderboard:** Top Creators now excludes creator fee shares emitted for the verification tokens, so a creator who also launched a public token is not credited with verification-token fees.

The connected wallet's own Profile page and claim flows are unchanged, so the creator of the verification tokens can still see and claim them there. Direct `/token/<address>` pages, `/docs`, `/api/snapshot`, and the market APIs are unchanged.

---

## 3. Deep Foundry Fuzz, Stateful Invariant & Live-Address Fork Verification

### A. Live-Address V1.1 Mainnet 196 Fork Suite (`contracts/test/V1_1LiveForkVerification.t.sol`)
Executed via `forge test --match-path test/V1_1LiveForkVerification.t.sol --fork-url https://rpc.xlayer.tech -vv` directly against the 6 live deployed V1.1 contracts:

| Test | Result | Verified Invariant |
| --- | --- | --- |
| `test_LiveV1_1_WiringAndQuoteHygiene` | PASS | Immutable wiring locks (`wiringLocked`, `taxRouterLocked`, `factoryLocked`), `allowedQuoteCount == 29`, `wHOODx`/`wCOINx`/`wAMZNx` disabled |
| `test_LiveV1_1_WokbLaunchSwapLockSlippageAndSplit` | PASS | Permanent LP lock (neither creator nor `LpLocker.owner()` can transfer NFT), CREATE2 anti-frontrun salt uniqueness, `LpLocker.Slippage` revert on unattainable `minQuoteOut`, exact 70/10/20 zero-dust split, creator claim |
| `test_LiveV1_1_UsdcQuotedBuybackReceiveAndGuards` | PASS | Direct OKB send reverts `OnlyWokb`, >500 bps tax reverts, `executeBuybackAndBurnQuote(..., 0)` reverts `ZeroMinOut`, full live USDC → WOKB → `withdraw()` → `FeeRouter.receive()` → `mainToken` burn |
| `test_LiveV1_1_HolderDividendsMultiActorAndDustSlotCap` | PASS | Same-block unstake reverts `SameBlockUnstake`, live reward sync & claim, 10× dust ERC-20 spam rejected with `UnsupportedRewardAsset` keeping tracked assets ≤ `MAX_REWARD_ASSETS` (8) |

### B. Full Fuzz (`--fuzz-runs 1500`) & Stateful Invariant Stress Suite
Executed via `forge test --no-match-path ".*Fork.*" --fuzz-runs 1500 --summary`:

- **Result (point-in-time, commit base `68de6ed`):** **29 test suites · 221 tests passed · 0 failed · 0 skipped**. This is a historical snapshot of that run. The current v1.7.0 baseline is **237 passed across 28 non-fork suites** (`forge test --no-match-path "*Fork*" --summary`), plus 32 fork tests across 9 suites; see [`docs/AUDIT_READINESS_REPORT.md`](../security/internal-reviews.md).
- Covers `AdversarialDrainAuditTest` (16 tests), `EdgeCaseAdversarialTest` (30 tests), `OKPadSecurityEdgeCasesTest` (18 tests), `OKPadV1_1SecurityFixesTest` (8 tests), `OKPadReferralVaultTest` (26 tests), and **7 stateful invariant suites** (`AdversarialProtocolInvariantTest`, `InvariantProtocolTest`, `FeeRouterInvariantTest`, `OKPadInvariantTest`, `OKPadHolderDividendsInvariantTest`, `OKPadReferralVaultInvariantTest`, `OKPadV2InvariantTest`) at `128` runs × `64` depth (`8,192` calls each).

---

## 4. Defensive Web & API Security Audit (`https://okpad.family`)

| Check | Status | Details |
| --- | --- | --- |
| HTTP Security Headers | PASS (Hardened) | Verified live `CSP`, `HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`. Hardened `web/next.config.ts` to emit explicit `Strict-Transport-Security: max-age=63072000; includeSubDomains` and strip localhost RPC origins from production CSP `connect-src`. |
| `/api/rpc` Proxy Allowlist & Caps | PASS | Verified live: `eth_sendRawTransaction` → `400 Unsupported RPC method`, `debug_traceTransaction` → `400 Unsupported RPC method`, `eth_getLogs` >100 blocks → `400`, `eth_chainId` → `200 0xc4`. Enforces `100 KB` body cap and per-IP sliding-window rate limit (`120 req/min`). |
| `/api/comments` Validation | PASS | Verified live malformed address → `400`. Enforces `8 KB` body cap, EIP-191 wallet signature, single-use nonce, 15s cooldown, 20/hr cap, and control/bidi character stripping. |
| `/api/referrals/codes` Validation | PASS (Hardened) | Verified live unknown code → `404`. Enforces EIP-191 signature with 10-minute expiry window. Hardened `POST` to enforce actual UTF-8 byte length (`4,096 B`) via `request.text()` before `JSON.parse` (closing chunked-transfer `content-length` omission). |
| `/api/token/*` & `/api/snapshot` | PASS | Strict `viem` `isAddress` validation (`400` on invalid addresses), no stack trace or env var leakage. |
| Wallet Approval Spender Audit | PASS | Audited every `approve` / `allowance` call across `web/` and `sdk/`: spenders are strictly `TAX_ROUTER_ADDRESS`, `SwapRouter02`, `HolderDividendPool`, or `DirectLaunchFactory`. **Zero** approvals target `Multicall3` (`0xcA11bde05977b3631167028862bE2a173976CA11`) or arbitrary addresses. |
| Metadata & XSS Hygiene | PASS | `web/lib/metadata.ts` restricts URLs to `https://` and `ipfs://` and blocks HTML/event-handler markup. Single `dangerouslySetInnerHTML` in `web/app/layout.tsx` is a static pre-fetch bootstrap script with strict `0x[a-fA-F0-9]{40}` regex validation. |
