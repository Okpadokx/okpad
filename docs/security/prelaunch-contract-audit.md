# Pre-launch contract audit (V1.6)

Internal review of the live V1.6 contracts before the official token launch. This is not a third-party audit.

- Date: December 31, 2026
- Chain: X Layer `196`
- RPC: `https://rpc.xlayer.tech`
- Method: Foundry fork tests against the live addresses. No mainnet transactions. `contracts/src` was not changed.
- Earlier review: [issue 169](https://github.com/Okpadokx/okpad/issues/169)

## Live targets

| Contract | Address |
| --- | --- |
| FeeRouter | `0x8F8C14014d215aD892454F93cfbb925073b1B8cF` |
| LpLocker | `0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64` |
| LaunchpadTokenDeployer | `0x04dC30216042379926887F1B29beFF071c891233` |
| DirectLaunchFactory | `0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe` |
| TaxRouter | `0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D` |
| HolderDividendFactory | `0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7` |
| BurnMap | `0x049b910DB77F70699cD5Ee253db8e0bFF7b31470` |
| Owner | `0x448311052223c8B090e9f5d0D5E33881f3AE97af` |
| Platform treasury | `0x3679a78B588e75877017875Da74ea62ea966239A` |

At the start of this review, `mainToken` was unset and `mainTokenLocked` was false. Three live launches were present. Their LP NFTs (`101068`, `101070`, `101108`) were owned by `LpLocker`.

## Critical

No test in this review showed a path for a stranger to take locked LP, claim another account's fees, or drain the buyback reserve.

## Results

Severity is the impact if the check failed.

| Check | Severity if it fails | Result | Test | Evidence |
| --- | --- | --- | --- | --- |
| Live wiring, owner, LP NFT custody | Critical | Pass | `test_Fork_LiveWiringAndOwner` | Owner matches `0x4483…97af`. Live LP NFTs owned by `LpLocker`. |
| Buyback sandwich and minOut | Critical | Pass | `test_Fork_BuybackSandwichAndMinOut` | After a 30-minute TWAP, `pokeBuyback` burns tokens. A large buy that moves spot past the TWAP band makes the next `pokeBuyback` revert `PriceOutOfRange`. |
| `pokeBuyback` caller reward limits | High | Pass | `test_Fork_PokeBuybackCallerRewardCaps` | Stranger cannot raise the reward. Owner cannot exceed 0.01 OKB or 200 bps. Paid reward stayed within the live cap. Reward callback could not re-enter `pokeBuyback`. |
| Holder dividends, late buy then sell | High | Pass | `test_Fork_DividendLateBuySellDoesNotCaptureRound` | A buyer after round close received none of that closed round. The buy-then-sell round trip lost the 1% pool fee. A 1-second hold earned less than a holder who stayed through the round. |
| Reentrancy on claims, tax sells, dividends, buybacks | Critical | Pass | `test_Fork_ReentrancyOnClaimsBuybackTaxAndDividends` | Re-entering `claimCreatorFees` from the payout callback did not pay twice. Dividend claim callback ran once. |
| Rounding and dust | High | Pass | `test_Fork_RoundingDustAndFeeConservation` | `previewSplit` and `routeFee` conserved 1, 2, 3, 9, 10 and 11 wei. |
| Fees claimed twice or by the wrong account | Critical | Pass | `test_Fork_FeesCannotBeClaimedTwiceOrByWrongAccount` | Stranger `claimCreatorFees` reverted `NothingToClaim`. Second creator claim reverted. Treasury payout went to the immutable treasury. |
| LP lock cannot be withdrawn early | Critical | Pass | `test_Fork_LpLockCannotBeWithdrawnEarly` | Owner, creator and stranger could not transfer the NFT or decrease liquidity. After a 365-day warp the NFT was still in `LpLocker` with liquidity. |
| CREATE2 salt bound to sender; 0C0C vanity | High | Pass | `test_Fork_Create2SaltBoundToSender`, `test_Fork_0c0cVanityMineAndLaunch` | Same user salt from another sender predicts a different address. The creator can still launch to the 0C0C prediction after the other sender uses that salt. |
| `setAndLockMainToken` owner-only and once | Critical | Pass | `test_Fork_SetAndLockMainTokenOwnerOnlyAndOnce` | Non-owner reverts. Zero, non-launch, and USDC-quoted tokens revert. Second lock reverts `MainTokenAlreadyLocked`. |
| Look-alike token launched first | High | Residual | `test_Fork_LookAlikeTokenResidual` | Anyone can launch a token with the same name and symbol. `setAndLockMainToken` checks that the address is a WOKB launch token, not the name. If the owner locks the look-alike, buybacks buy that token. LP and fee claims are unchanged. |
| Fee-on-transfer quote | High | Residual | `test_Fork_FeeOnTransferQuoteProbe` | If the owner allowlists a 1% fee-on-transfer quote, a launch with an initial buy reverts `STF`. A launch with no initial buy succeeds. Live allowlisted quotes are assumed to be plain ERC-20s. |
| Unbounded loops and gas griefing | Medium | Pass | `test_Fork_LoopsStayBoundedAndCollectStillWorks` | `batchClaimFor` over 80 addresses stayed under 8,000,000 gas. A gas-burning fee recipient did not block a later `collectFees`. |
| Owner cannot move LP or others' fees | Critical | Pass | `test_Fork_OwnerKeyCannotMoveLpOrFees`, `test_Fork_OwnerKeyCannotMoveLpOrOthersFees` | Owner could not transfer the LP NFT, claim another creator's fees, or rewire locked contracts. |
| BurnMap minOut and custody | High | Pass | `test_Fork_BurnMapMinOutAndNoCustody` | A take with an impossible `minCoinsOut` reverted. The map balance did not change. |
| Fees in equal fees out | Critical | Pass | `invariant_FeesInEqualFeesOut` | 64 runs, 2,048 calls. Collected native fees equalled creator + treasury + buyback credits. Claimed plus still held matched accrued amounts. |
| LP never released | Critical | Pass | `invariant_LpNeverReleased` | 64 runs, 2,048 calls. After trades, collects, warps and steal attempts, the NFT stayed in `LpLocker` and liquidity did not fall. |
| Slither High/Critical | High | Pass | Slither 0.11.6 | 18 High, 0 Critical. All 18 High findings are already listed in `contracts/slither-reviewed.json`. No unreviewed High or Critical finding. |

## What the owner key can do

- Set the launch fee for future launches, at most 1 OKB.
- Add, update, or disable quote assets for future launches.
- Call `setAndLockMainToken` once. The token must be a WOKB launch from this factory.
- Change buyback cooldown, pacing, clip size, caller reward, and TWAP guard inside the on-chain bounds.
- Pause a quote conversion route. After the route lock, a new route needs a 48-hour proposal.
- When pool TWAP is unavailable, swap parked token-side fees with the owner's own `minQuoteOut`.
- Transfer ownership in two steps, or renounce it.

## What the owner key cannot do

- Withdraw, decrease, or transfer a locked LP NFT.
- Mint launch tokens, pause transfers, or blacklist wallets.
- Change the 70/10/20 split or the platform treasury.
- Change a launched token's fee recipient, quote, or extra tax.
- Claim another account's creator fees.
- Unlock `mainToken` after it is set.
- Take the buyback reserve to an arbitrary address. Buybacks swap into the locked main token and send the tokens to `0xdead`.

If the owner key is stolen before `mainToken` is locked, the attacker can lock a look-alike WOKB launch as the buyback target. That misdirects future buybacks. It does not unlock LP or other users' fee balances. Lock the intended official token only after checking the address, quote, and creator.

## Plain-English summary

The live V1.6 contracts kept the defenses this review checked. Locked liquidity stayed locked. Fees could not be claimed twice or by the wrong account. Buybacks refused a manipulated spot price and paid only a capped caller reward. A holder who bought just before a dividend payout and sold just after did not take the closed round. CREATE2 salts stay tied to the launching wallet, so another sender cannot take a creator's 0C0C address.

Two launch-day checks sit outside the contracts. The owner must lock the intended main token, not a look-alike with the same name. Quote assets must stay plain ERC-20s; a fee-on-transfer quote can be allowlisted by the owner and then breaks a launch that includes an initial buy.

## How to rerun

```bash
cd contracts
forge test --match-path "test/security/*Fork*" --fork-url https://rpc.xlayer.tech -vv
```

CI skips these files because the path contains `Fork` and the jobs do not use a live RPC.

## Limits

- Fork tests use live bytecode and live Uniswap V3 pools. They do not send mainnet transactions.
- Quote-token issuer freeze, frontend signing, and keeper liveness are outside this contract pass.
- Issue 169 already recorded that conversion accounting assumes plain ERC-20 quotes with no transfer callbacks.
