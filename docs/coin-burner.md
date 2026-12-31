# Buy Back and Burn

A creator chooses at launch who gets the coin's creator fees: a wallet, the coin's holders, or the coin itself. With the last choice the fees buy the coin in its own pool and send it to `0x000000000000000000000000000000000000dEaD`.

Status: the contracts are written and tested, but not deployed. There has been no independent audit.

## How It Works

1. `CoinBurnerFactory.burnerFor(coin)` gives every coin an address of its own, known before the coin exists. The launch names it as fee recipient. The live launch contracts need no change.
2. Fees build up for that address in `FeeRouter`, like for any creator.
3. Anyone calls `burn(coin)` on the factory. The first call also creates the burner. Fees from before that wait in `FeeRouter` and are not lost.
4. The burner collects the coin's pool fees, claims the creator share, buys the coin and burns everything it bought, in one transaction. The caller gets no reward.

This is separate from the buyback of the OKPad token, which every coin's fees support in the same way whatever its creator chooses. See [Fees and Buybacks](fees-and-buybacks.md).

## Rules

- **Fixed at launch.** The choice can't be changed later, and the creator can't take the fees back.
- **No owner.** Nobody can pause, upgrade or redirect a burner, and there is no function to withdraw from it.
- **Any pair coin.** Fees in OKB or in the pair coin of the launch are spent as they are.
- **Price limit.** A burn buys up to 1.9% above the lowest of four recent averages: up to 30 minutes, and three slices of the last 3 minutes. If the price is higher, it waits. What the pool can't sell within the limit stays for the next burn.
- **Time limit.** At least 5 minutes between two burns, and a new coin needs 3 minutes of price history.

## Limits and Risks

- A price that keeps rising delays burns until the average catches up.
- A burn needs somebody to call it. If nobody does, fees wait and are not lost.
- Buying before a burn and selling after it in the same block costs more in pool fees than the price can move. Someone who holds a coin for longer can still profit from burns, as from any buyback.
- Burning lowers the supply. It does not promise a price.
- OKB sent to the burner of a coin that is not paired with OKB, and any other token sent to a burner, is lost.
- If a creator sends two launches at once, the second coin can end up with another address than its launch expected. `createMoved` then gives it the burner it named. It proves that the expected address never became a coin and never can.

## Checking and Deploying

```bash
cd contracts && forge test --match-path "test/addons/CoinBurner.t.sol"
node scripts/burn-map/deploy-burn-map.mjs --contracts coin-burner --commit <sha>
```

The second command is a simulation. See [scripts/burn-map](../scripts/burn-map/README.md) for a real deployment. It is one transaction: the factory deploys the contract that every burner is cloned from.
