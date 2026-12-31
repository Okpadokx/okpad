# Known Risks and Limits

There has been **no independent third-party audit yet**. Read these known limits before launching or trading on OKPad.

## Contract and Protocol Limits (Live V1.6)

Items marked V1.5 only matter for tokens launched on V1.5.

1. **Single-EOA ownership:** The ownable contracts of V1.6 and V1.5 are currently owned by a single EOA (`0xf9CA8656f11e9F867363fD42A737C6837244bA1A`). V1.6 transfers ownership in two steps; on V1.5, `DirectLaunchFactory`, `FeeRouter`, `LpLocker` and `LaunchpadTokenDeployer` transfer in one. A compromised owner key could raise `launchFeeOKB` (up to 1 OKB on V1.6, uncapped on V1.5), pause quote conversion routes, or lock `mainToken` to an unintended address while `mainToken` is still unset. It cannot withdraw locked LP or user balances. See [Admin Powers](./admin-powers.md).
2. **Direct Uniswap swaps skip optional token tax:** Tokens with `extraTaxBps > 0` only charge the extra tax when traded through [`TaxRouter.sol`](../contracts/src/TaxRouter.sol). Direct Uniswap V3 swaps bypass `TaxRouter` and pay only the 1% pool fee.
3. **V1.5 only, price history on busy pools (32 slots):** V1.5 initializes launch pools with 32 Uniswap V3 observation slots. On X Layer's ~1-second blocks, a token traded in almost every block can overwrite 32 slots in under 60 seconds, preventing the 60-second TWAP check in [`LpLocker.sol`](../contracts/src/LpLocker.sol) from succeeding during fee collection. When that happens, token-side fees park in `pendingTokenFees` until TWAP history is available or the owner calls `swapPendingTokenFees`. V1.6 asks for 300 slots.
4. **V1.5 only, all-or-nothing parked fee swaps:** `LpLocker` attempts to swap the full collected token-side fee batch inside the TWAP price bound. If a large parked batch exceeds available liquidity within the TWAP tolerance, the swap parks instead of partially filling. V1.6 sells what fits and parks the rest.
5. **Late-buyer capture of released parked fees:** V1.6 releases a dividend token's parked fees to holders over 24 hours, which limits this. On V1.5 they arrive at once. In `HolderDividendPool`, balance-time resets at the start of each round. If a large backlog of parked fees is released right after a new round opens, buyers active from the start of the new round share those fees based on the new round's balance-time ([dividends](./dividends.md#known-edge-case-late-buyers-and-released-parked-fees)).
6. **Referrals not live:** `ReferralVault.sol` is not deployed on mainnet and `FeeRouter` does not route any referral share.
7. **Token launch risk:** Anyone can launch a token on OKPad. "Launched on OKPad" and "LP locked" only mean the token used the factory and its initial LP NFT is in `LpLocker`. They are not a review or endorsement of any token.
8. **Quote-token issuer freeze on `LpLocker` pauses tax dividends too:** For ERC-20 quote tokens whose issuer can freeze or blacklist addresses, if the issuer freezes [`LpLocker.sol`](../contracts/src/LpLocker.sol), LP fee collection reverts on the quote transfer. Because [`HolderDividendPool.sol`](../contracts/src/HolderDividendPool.sol) (`syncRewards()`) collects LP fees before pulling accrued fees from `FeeRouter` and only ignores `NothingToCollect()`, dividends from trade tax in `FeeRouter` also wait until the locker is unfrozen. Nothing is lost, and selling through [`TaxRouter.sol`](../contracts/src/TaxRouter.sol) or directly on Uniswap V3 continues to work.

## Operational Risks

- **Keeper liveness:** If the dividend keeper stops running, rounds do not close automatically. Holders can still call `syncRewards()` (which also closes a round that is ready) and `claim()` directly on-chain ([source](../contracts/src/HolderDividendPool.sol)) ([run-the-bot](./run-the-bot.md)).
- **RPC availability:** The web app and CLI rely on X Layer RPC endpoints (`https://rpc.xlayer.tech` and configured fallbacks).
