# OKPad V1.5 Live Mainnet Verification & QA (X Layer Mainnet 196)

> **New launches use V1.6.** The addresses are in [Contracts](./contracts.md). Tokens launched on V1.5 stay on the contracts below and keep trading, earning and paying dividends. This page is the record of the V1.5 deployment.
>
> Deployment and live end-to-end verification are complete. The separate live automatic buyback test is recorded in section 5. V1.5 superseded V1.4. Source-level facts below were checked against the integrated V1.5 contracts; the deployed contract source is `87aaa47` (contract sources are unchanged from `87aaa47` through `fa24213`).

- **Network:** X Layer Mainnet (Chain ID `196`) · RPC `https://rpc.xlayer.tech`
- **Deployed:** Dec 29, 2026, 4:02 PM ET (start block) to 4:05 PM ET (final route-lock block); blocks `79,809,137`–`79,809,277`. All 66 deployment and setup transactions succeeded.
- **Deployer / Owner:** `0xf9CA8656f11e9F867363fD42A737C6837244bA1A` (matches V1.4; confirmed on-chain, `FeeRouter.owner()`)
- **Platform Treasury:** `0x3679a78B588e75877017875Da74ea62ea966239A` (matches V1.4; confirmed on-chain, `FeeRouter.platformTreasury()`)
- **Supersedes:** OKPad V1.4 (blocks `79,791,453`–`79,791,529`; see [V1.4 Mainnet Verification](./archive/v1-4-mainnet-verification.md))
- **Source commit:** `87aaa473e3dcc06807171ed2e0e376ff68532022` (includes launch fix `5f7a2bd` and dividend fix `fa0076b`)

---

## 1. Deployed Contracts

| Contract | Address | Block | Deployment Tx | Sourcify (196) |
| --- | --- | ---: | --- | --- |
| `FeeRouter` | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` | `79809137` | `0x6bfd2b8882cf58f3830e9ded7ffc682d58ec2a93ec3b6d6e51887b5765e6bb23` | `exact_match` (creation and runtime) |
| `LpLocker` | `0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060` | `79809140` | `0x247e9e74fb3b2dad218c20a62390f2b96529167bb880f3591ce02377ccdff2fb` | `exact_match` (creation and runtime) |
| `LaunchpadTokenDeployer` | `0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189` | `79809143` | `0x1181262a5a9b38d83502690687db43d020ea37d8091b0fb0f69bc0b91314c569` | `exact_match` (creation and runtime) |
| `DirectLaunchFactory` | `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529` | `79809145` | `0x4bbc7b206be79c2b4a875901cda370361f96a9e5928f5045537ebe95a9696de3` | `exact_match` (creation and runtime) |
| `TaxRouter` | `0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621` | `79809150` | `0x7edbcfe8257ee77aa74c2239e75c96414ef265f03d4395c3de5d9cd2f34dce4b` | `exact_match` (creation and runtime) |
| `HolderDividendFactory` | `0x874383527c3d2a4284F0CeC661631B8ef2452661` | `79809153` | `0xa9da98549bc2ef258b6f4e5cbf558216055889bc1aa2d7e7c815782a540f7cf4` | `exact_match` (creation and runtime) |
| `HolderDividendPool` (impl) | `0xFA7d22B5df7Da9250552715D381dcBd3F4710a33` | `79809153` | `0xa9da98549bc2ef258b6f4e5cbf558216055889bc1aa2d7e7c815782a540f7cf4` (created by the `HolderDividendFactory` deployment) | `exact_match` (runtime bytecode only) |

Route lock: `FeeRouter.lockQuoteConversionRoutes()` tx `0x23a79b0629dbca86b2ca9c495ef3905e6b914bf972c93e71d77818ebc855b9b3` (block `79809277`). `quoteRoutesLocked()` reads `true`.

- **Allowlisted quote pairs:** 29 (WOKB + 28 ERC-20 quotes) — confirmed on-chain, `allowedQuoteCount() == 29`, and the on-chain list matches the 29-quote list
- **Fee split:** `7000` bps creator / `1000` bps treasury / `2000` bps buyback reserve — confirmed on-chain and by live fee collections (below)
- **Launch fee:** `0.01 OKB` (`10000000000000000` wei) — confirmed on-chain
- **`mainToken`:** `0x0000000000000000000000000000000000000000` (unset) — confirmed on-chain after the live E2E run
- **Quote conversion routes:** 25 configured (3 direct, 22 two-hop); wGOOGLx, wMSTRx, and wCRCLx left unconfigured — confirmed by the live E2E run
- **Deployment gas / cost:** `25,974,218` gas across all 66 transactions / `0.000519484385974218 OKB`

---

## 2. What Changed in V1.5

1. **Cancun EVM target for X Layer 196 (launch fix, commit `5f7a2bd`).** The V1.4 contracts were compiled for the Osaka EVM target and contained the `CLZ` opcode (`0x1e`), which X Layer Mainnet does not support. Launches quoted in anything other than OKB reverted on the live chain with `EVM error: NotActivated`; OKB-quoted launches and trading worked. V1.5 sets `evm_version = "cancun"` and `hardfork = "cancun"` in `contracts/foundry.toml` and pins OpenZeppelin Contracts `v5.7.0` (`cab19933`).
2. **Opcode CI guard.** `scripts/check-evm-opcodes.mjs` runs in CI after `forge build` and fails if the Cancun target is not set, if any V1 contract artifact was compiled for another EVM version, if bytecode exceeds EIP-170 / EIP-3860 limits, or if an unsupported opcode (including `CLZ`) appears.
3. **`LaunchpadTokenDeployer` & `LaunchpadToken` transfer hook.** `LaunchpadTokenDeployer` extracts `LaunchpadToken` creation bytecode out of `DirectLaunchFactory` (one-shot `setFactory`, `predict`, `deploy`) so `DirectLaunchFactory` stays comfortably below the 24,576-byte EIP-170 limit. `LaunchpadToken` adds a one-shot `setDividendPool` setter and an `_update` transfer hook that notifies `HolderDividendPool.onTokenTransfer` when Holder Dividends are enabled (no-op when disabled).
4. **Deploy script post-deploy checks.** `DeployMainnet.s.sol` requires `PLATFORM_TREASURY` and asserts the one-shot wiring (`locker.factory`, `tokenDeployer.factory`, `feeRouter.factory`, `feeRouter.locker`, `feeRouter.taxRouter`, `factory.dividendFactory`, `dividendFactory.taxRouter`) and `allowedQuoteCount() == 29`. It configures 25 quote conversion routes and calls the one-shot `lockQuoteConversionRoutes()`.
5. **Automatic no-staking holder dividends via on-chain time-weighted rounds.** Replaces V1.4 staking pools with backward-looking time-weighted rounds computed 100% on-chain (`weight = balance × seconds held since the previous round`). Fees are credited in full when `syncRewards()` closes a round; full exit (`balance == 0`) before round close forfeits that round's weight to remaining holders (partial sells keep weight); zero total weight carries fees over; a round closes only after 300 seconds and only once waiting rewards reach the pool's `minRoundReward` floor; exclusions are fixed to burn addresses (`0x0`, `0x1`, `0xdead`), the dividend pool, `HolderDividendFactory`, the token's own V3 pool, `DirectLaunchFactory`, `FeeRouter`, `LpLocker`, `SwapRouter02`, the V3 position manager, and `TaxRouter`; for dividend tokens, LP fees are collected only through the pool's `syncRewards()`; a permissionless keeper closes rounds around ~$1.50 accrued and pushes payouts to wallets (carrying over shares under ~$0.15) with an on-chain `claim()` fallback and 90-day expiry on undeliverable payouts. Addresses NEW-M1 and NEW-L1. See [Holder Dividends](./dividends.md).
6. **Automatic buyback & burn.** The executor-only buyback paths are removed. Once the owner locks the platform main token, anyone can call `pokeBuyback()` and `convertQuoteToBuyback(address)`, which are TWAP-guarded and send bought tokens to `0x000000000000000000000000000000000000dEaD`. See [Fees and Buybacks](./fees-and-buybacks.md).

Not changed in V1.5: NEW-L2 (`LaunchMath` tick approximation for quotes with `startingMc > ~5.5e28`) and NEW-L3 (WOKB `setQuote` metadata vs hardcoded 32 / 100 / 200 OKB ranges). Neither affects the 29 current quotes while the WOKB presets stay unchanged.

---

## 3. Pre-Deployment and Release Checks

| Check | Expected | Result |
| --- | --- | --- |
| `forge build && node scripts/check-evm-opcodes.mjs` | All V1 artifacts (including `LaunchpadTokenDeployer`) target `cancun`, under EIP-170/EIP-3860, no disallowed opcodes | Pass on the post-deploy tree (all 9 V1 contracts) |
| Full non-fork Foundry suite | 0 failed | 301 passed, 0 failed, 0 skipped (32 suites) on the post-deploy tree based on `fa24213` |
| Full fork suite under `--hardfork cancun` | 0 failed | 41 passed, 0 failed, 0 skipped (12 suites; forge test --match-path "*Fork*" --fork-url https://xlayerrpc.okx.com --hardfork cancun) |
| NEW-M1 regression (time-weighted round anti-sniping) | Late buyer around fee collection earns only negligible time-weighted share; full exit before round close forfeits round weight | Pass on source `7ed68bd` (`test_AntiSniping_MinRoundLength_And_LateBuyer`, `test_FullExit_ForfeitsRoundWeight_ToOtherHolders`) |
| NEW-L1 regression (zero eligible weight carry-over) | Fees arriving with zero eligible weight carry over rather than releasing to a 1-wei first buyer | Pass on source `7ed68bd` (`test_ZeroHolder_CarriesFees_And_ResetsClockOnFirstBuyer`) |
| Automatic payout, `claim()` fallback, and 90-day expiry tests | Keeper push succeeds with bounded gas; reverting receiver stays claimable 90 days then returns to pot | Pass on source `7ed68bd` (`test_UndeliverablePayout_90DayExpiry_IsolatedFromFreshRewards`, `test_BatchClaimFor_Native_ResistsGasGriefAndReturnBomb`, `test_BatchClaimFor_ERC20_FailingRevertFalseUsdtAndReturnBomb`) |
| Permissionless treasury sweep | Anyone can call `claimTreasuryFees` / `claimTreasuryFeesQuote`; funds go only to `platformTreasury` | Pass on source `7ed68bd` (`test_TreasurySweep_PermissionlessNativeAndQuote_OnlyTreasuryReceivesFunds`) and live (below) |
| Automatic buyback suite | Permissionless TWAP-guarded `pokeBuyback` / `convertQuoteToBuyback`; bought tokens sent to `0x…dEaD` | Pass on source `1ecd7ef` (buyback integrated on top of `7ed68bd`): non-fork 292/292, fork 40/40 including `AutoBuyback.t.sol` 14/14 and `AutoBuybackFork.t.sol` 4/4 |
| Live `eth_call` simulation of launches with the V1.5 factory | Succeeds (no `NotActivated`) | Pass: launch simulation succeeded for all 29 quotes on the live V1.5 factory (read-only preflight, Dec 29, 2026, 4:07 PM ET) |
| Dry-run deployment | Succeeds, no broadcast | Pass: `DeployMainnet.s.sol` simulation of source `87aaa47` against X Layer completed with 66 transactions and no broadcast |

Other release suites on the post-deploy tree: SDK 89/89, MCP 30/30, CLI 46 passed and 1 skipped (optional live read, `OKPAD_CLI_LIVE` not set), indexer 37/37, keeper 39/39, web unit 101/101 including the inline error-handling change. Manifest parity, risk map (103 mapped test references, 37 items), and the ABI sync check passed.

---

## 4. Live Mainnet E2E Verification

Run on Dec 29, 2026, 4:09–4:16 PM ET. Result: **126/126 checks passed**, 29/29 quote launch simulations passed. The first pass recorded 118 passed and 8 failed; those 8 were expected-revert checks where the RPC client reported the revert without revert data. An independent read-only re-check with `eth_call` decoded the expected errors: `OnlyAuthorizedCollector()` (6 checks), `InsufficientGasForCollection()` (1), and `MainTokenNotLocked()` (1).

Total live spend: `0.003328146666301572 OKB` net across the test wallets (gas plus unrecovered trade costs).

There was no untaxed plain OKB launch in this run. The OKB-quoted launches were the taxed launch (V15TAX, 2% extra tax) and the automatic-dividend launch (V15DIV).

| Check | Result | Receipt / Address |
| --- | --- | --- |
| OKB-quoted launch with 2% extra tax (V15TAX) | Pass | Token `0x9B3a9C20C583b1F050088FA073cbB634A507badC` · Pool `0x441880Ee6b40402EA78AEEa75a52F09343bb4C5F` · LP NFT `#100184` · Tx `0x5a9bdae749fb539254c6b8fad335f6626a3be3694c97db0033a6cfabfab4502c` |
| Non-OKB quoted launch (USDC, V15USD) — the V1.4 failure case | Pass | Token `0xf23B54765BEb6CF53Ce9d58d7e2a4E3e0EB0d723` · Pool `0x9d35eD2F7700cfC7CA6163cF38e4c872Cb95a4b7` · LP NFT `#100180` · Tx `0x60bd08068587a5aeb642bc330b1d03a7da35d606166b491991ea2f2d1271f75e` |
| Atomic automatic-dividend launch (V15DIV) | Pass | Token `0x1C3Bc7A3557321b1A1B154AC811610e21CB86BE1` · Pool `0x55F7CEC584f95d80adA305828B2D08eaBEBA0559` · Dividend pool `0x5937681f60E17CED9caE80B2B3029fCB17749dcF` · LP NFT `#100181` · Tx `0x5a3184272591be1d207413cb34dfc310a2cf69128b3871691e145b0cddc942f6` |
| CREATE2 prediction through `LaunchpadTokenDeployer` | Pass | `factory.predictToken` and `tokenDeployer` prediction matched all 3 launched tokens |
| Buy and sell on a test token | Pass | V15USD buy tx `0x7e071c0dfee4da86dc60c1738de4d1b940e1676a0171bcf5efdfc0b9e26517c2` · sell tx `0x70454ae7fc11e5fdd601fc2e119d469d9df061901563e40ab4114aea1f87e6e1`; V15TAX buy tx `0x746473315cae8d364664aaed19a85285cd8821acc1d3c6eefb9bb433b45ed3e4` · sell tx `0x5491845c91c140f162de957fb5161c25344795faa16290fe1c68f8f9d123fec5` |
| `LpLocker.collectFees` and 70/10/20 split | Pass | V15TAX collect tx `0x2807c546d47f3cf24fa8854675e9a202a3caeb5db73fc071badb980dabc1a143` · total `239599999999999` wei · Creator `167720000000001` wei · Treasury `23959999999999` wei · Buyback `47919999999999` wei. V15USD collect tx `0xc16fff06935de53310ad3364a9366901417ef50486e6fce26d480fee208de674` · total `1943` USDC units · Creator `1361` · Treasury `194` · Buyback `388` |
| Tax routing and 70/10/20 split (V15TAX, 2% tax) | Pass | Buy tax total `40000000000000` wei (creator `28000000000000`, treasury `4000000000000`, buyback `8000000000000`); sell tax total `77672618819825` wei (creator `54370833173878`, treasury `7767261881982`, buyback `15534523763965`) |
| Creator fee claims | Pass | V15USD `claimCreatorFeesQuote` tx `0x06a788b3b69bcabbdad9bdfacb6697201e7f02a430d24ab9f4fba23f4d706d96` · V15TAX `claimCreatorFees` tx `0x1c4acf10a0de87e0236e0efd65964f35c5575b48a5c6ca753cf04b2ce4df21e1` |
| Automatic dividend round accrual, round close (`syncRewards`), and third-party payout | Pass | Round close tx `0x9aa823e8f0d60a210ba089cfcae70f013c48791a360a1ba00da7d4c2a70070a7` (rounds 0 → 1, distributed `35310209447610722` wei) · `batchClaimFor` payout tx `0xe8c8e9b5ce6912528a634a5d68e4e69490d24d52f65c17eb542e3eac6b5d3af6` (holder received `35310209447610721` wei, nothing left pending) · direct top-up tx `0xf3bb4b72bfd89697ff23c8839dc5e308f1825f61121853d3e7b11f4f9d9bf1ac` |
| Dividend LP fee collection only through `syncRewards()` | Pass | Direct `LpLocker.collectFees` / `collectFeesForToken` by ordinary wallet, owner, and third party reverted with `OnlyAuthorizedCollector()`; `syncRewards` with 1,000,000 gas reverted with `InsufficientGasForCollection()`; the `syncRewards` LP collection split was exact 70/10/20 and the creator share went to the dividend pool |
| LP NFT lock | Pass | For all 3 launches the LP NFT is owned by `LpLocker`, and transfer, `decreaseLiquidity`, and burn by the user were rejected |
| Permissionless treasury sweep | Pass | Native `claimTreasuryFees` from a third party tx `0x5ce412dd7358dcf607203ba5bee492d70d9fc69e36661138eb08a6932b4be426` paid `3914328611540655` wei to the treasury · USDC `claimTreasuryFeesQuote` tx `0xa2087189de887d220009e56001b8f635db24ad937a1ac2b5651f1203e28ea14e` paid `194` USDC units; callers received nothing |
| Buyback settings and guards while `mainToken` is unset | Pass | `BURN_ADDRESS` is `0x…dEaD`; 25 routes match the deployment script; `pokeBuyback` reverted with `MainTokenNotLocked()`; `convertQuoteToBuyback` reverted; `canPokeBuyback` reported not ready; removed executor functions no longer exist |
| Admin calls from an ordinary wallet | Pass | 11 owner-only calls reverted for an ordinary wallet |
| `mainToken` remains unset | Pass | `0x0000000000000000000000000000000000000000` |
| Explore UI hiding of V1.5 test tokens | Added in this release (site not yet redeployed) | V15USD `0xf23B54765BEb6CF53Ce9d58d7e2a4E3e0EB0d723`, V15DIV `0x1C3Bc7A3557321b1A1B154AC811610e21CB86BE1`, V15TAX `0x9B3a9C20C583b1F050088FA073cbB634A507badC` are in `HIDDEN_EXPLORE_TOKENS` (`web/lib/config.ts`, 11 entries) |

---

## 5. Live Automatic Buyback Verification

Run on X Layer Mainnet (`196`) on Dec 29, 2026, 4:19–4:30 PM ET, from source `fa2421353a1b41e32373d41b9c57fb63b47608d9`. Contract bytecode was built from `87aaa47`, the same source as the V1.5 deployment in section 1. Result: **24/24 checks passed**. A separate read-only review of the on-chain receipts confirmed the results.

This test used a **separate test deployment**, so that a test token could be locked as the main token. No buyback was executed on the V1.5 `FeeRouter` in section 1. After this test, that `FeeRouter` (`0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a`) still had `mainToken` unset and `mainTokenLocked == false`. The four test contracts match the `87aaa47` build and the corresponding V1.5 contracts when immutable values are masked. The test `FeeRouter`'s treasury was the deployer.

| Contract | Separate buyback test deployment | V1.5 deployment (section 1) |
| --- | --- | --- |
| `FeeRouter` | `0x6AFE586475f981D9fbC84e8ec1e95bA929240f7a` | `0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a` |
| `LpLocker` | `0xc3dEC0b79822fD1f02A71334729037E885bFa485` | `0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060` |
| `LaunchpadTokenDeployer` | `0xAa83A3a0683656Ea689CdcA0557A49429ea2de89` | `0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189` |
| `DirectLaunchFactory` | `0x113864c80b951AE9741380f886605f7753d502F2` | `0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529` |

The test main token was BBTEST (`0x36e2E621588ef406DE4B22BC20EC5b818fae0067`), locked only on the test `FeeRouter` in tx [`0x063473f3…bb4e`](https://www.oklink.com/xlayer/tx/0x063473f3d188e10bc63903b51205dae10ccbcf41a81c0eaa4480e0c52eecbb4e). It is not an official OKPad token.

### Buyback, burn and conversions

- **Buyback and burn:** [`0x6e6340e9…4a3a`](https://www.oklink.com/xlayer/tx/0x6e6340e9e8c9d6978bd6996d6f4c9b055bb7aa587b13fe9e5554b21e55354a3a) (block `79,810,782`), sent by the non-owner test keeper `0x7cc8017895789308FAe179ed4964795609D84355`. `pokeBuyback()` swapped `0.00099` WOKB and sent `24973.507197225186747626` BBTEST to `0x000000000000000000000000000000000000dEaD`. The burn address balance, `totalMainTokenBurned`, and the transferred amount matched. `totalSupply` was unchanged because the burn is a transfer to that address. The caller received a `0.0000099` OKB reward; the transaction used `328,097` gas (`0.000006561940328097` OKB).
- **One-hop conversion:** [`0xc7ee1e61…d55b`](https://www.oklink.com/xlayer/tx/0xc7ee1e615beaed03260f6283f80188aed1a7b63fd3e2e960ab455a3347edd55b) converted USDC to `0.000001146522091721` WOKB and added `0.000001135056870804` OKB to the buyback reserve after the caller reward.
- **Two-hop conversion:** [`0x3cdce9ae…99c3`](https://www.oklink.com/xlayer/tx/0x3cdce9ae286da12273f1c458aa8c109c3cb278019b3d9ec7ee41e9592f2099c3) converted xETH → USDG → WOKB and added `0.000001742740783914` OKB to the buyback reserve.

### Checks

| Check | Scenario | Result | Detail |
| --- | --- | --- | --- |
| `schedule_cooldownTooLow` | Set buyback cooldown below the minimum | Pass | Reverted with `InvalidParameter` |
| `schedule_pacingBelow1h` | Set pacing window below 1 hour | Pass | Reverted with `InvalidParameter` |
| `schedule_pacingLessThan10xCooldown` | Set pacing window below 10 times the cooldown | Pass | Reverted with `InvalidParameter` |
| `schedule_minBelowFloor` | Set minimum buyback below the floor | Pass | Reverted with `InvalidParameter` |
| `reward_aboveMaxBound` | Set caller reward above the allowed maximum | Pass | Reverted with `InvalidParameter` |
| `reward_bpsAboveMaxBound` | Set caller reward share above the allowed maximum | Pass | Reverted with `InvalidParameter` |
| `priceGuard_minTwapBelow5m` | Set minimum TWAP window below 5 minutes | Pass | Reverted with `InvalidParameter` |
| `priceGuard_devAbove10pct` | Set price deviation above 10% | Pass | Reverted with `InvalidParameter` |
| `nonOwner_setBuybackSchedule` | Non-owner changes the buyback schedule | Pass | Reverted with `OwnableUnauthorizedAccount` |
| `ownerSettingsInBounds` | Owner sets buyback settings within bounds | Pass | Succeeded |
| `pokeBeforeLock` | Buyback before the main token is locked | Pass | Reverted with `MainTokenNotLocked` |
| `pokeBelowThreshold` | Buyback below the minimum reserve | Pass | Reverted with `BelowBuybackThreshold` |
| `routeLock_repointFeeTier` | Repoint a locked route to another fee tier | Pass | Reverted with `QuoteRouteLocked` |
| `routeLock_repointIntermediate` | Repoint a locked route to another intermediate token | Pass | Reverted with `QuoteRouteLocked` |
| `routeLock_zeroMaxQuote` | Set a locked route's maximum quote amount to zero | Pass | Reverted with `InvalidParameter` |
| `routeLock_repointWhilePaused` | Repoint a locked route while it is paused | Pass | Reverted with `QuoteRouteLocked` |
| `routeLockAndPauseResume` | Pause and resume a locked route | Pass | Succeeded |
| `pokeBeforeTwap` | Buyback before TWAP history is available | Pass | Reverted with `TwapUnavailable` |
| `convertPausedReverts` | Convert a quote through a paused route | Pass | Reverted with `QuoteRoutePaused` |
| `oneHopConvertUsdc` | One-hop conversion, USDC → WOKB | Pass | +0.000001135056870804 OKB |
| `twoHopConvertXeth` | Two-hop conversion, xETH → USDG → WOKB | Pass | +0.000001742740783914 OKB |
| `priceGuard_PriceOutOfRange` | Conversion rejected when price is outside the allowed range | Pass | Reverted with `PriceOutOfRange` |
| `pokeBuyback` | Permissionless buyback and burn | Pass | burned=24973.507197225186747626 to 0x...dEaD, reward=0.0000099 OKB |
| `cooldown_CooldownNotElapsed` | Second buyback before the cooldown ends | Pass | Reverted with `CooldownNotElapsed` |

### Interrupted steps and recovery

- One test buy, [`0x203b3428…95cf`](https://www.oklink.com/xlayer/tx/0x203b3428491e1d9f6081e477ae664c9aa8a3e81b04d77ab07c285a01ddf195cf) (block `79,810,239`), reverted because the test script set a gas limit of `129,676`, below the estimated `135,645` gas. The script's gas margin was increased and the buy succeeded when retried.
- The first price-guard attempt did not move the guard pool's price far enough to exceed the route's 1% limit, because an outside swap had already changed that pool. A larger test swap moved the price by about −3.46%, after which the conversion reverted with the expected `PriceOutOfRange()`.
- Neither retry changed the expected results of the checks.

All 98 recorded transactions in the completed run's final record succeeded. Recoverable creator and treasury fees and test leftovers were returned to the deployer, the temporary guard-pool liquidity was removed, and the test keeper was emptied. The launch LP positions remain locked. The buyback reserve has no withdrawal path, so `0.008128799298761778` OKB remained as `pendingBuybackOKB` on the test `FeeRouter`, along with small quote-reserve and fee remainders. Outside wallets also traded the test tokens during the run; the deployer held `0.132883208689850607` OKB afterwards, compared with `0.111713038865227591` OKB before.
