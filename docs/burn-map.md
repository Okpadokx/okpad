# Burn Map

One shared map of 100 tiles for every OKPad coin that is paired with OKB. To put a coin on a tile you buy that coin with OKB in its own pool, and every coin bought is burned in the same transaction.

Status: live on X Layer Mainnet 196. The addresses are in [Contracts](contracts.md#burn-map). There has been no independent audit.

Contracts: [`BurnMap.sol`](../contracts/src/addons/BurnMap.sol) and [`BurnMapCommand.sol`](../contracts/src/addons/BurnMapCommand.sol). They are add-ons. The launch contracts do not know about them and were not changed.

## Rules of the map

- 10 x 10 tiles. Tile id = row x 10 + column, from 0 to 99.
- A free tile costs 0.005 OKB.
- After someone pays P for a tile, its price is 1.25 x P. It then falls in a straight line to 0.005 OKB over 24 hours and stays there.
- Anyone can take any tile for any supported coin. A coin can take its own tile again, which raises the price.
- All OKB sent is spent, also when it is more than the price. The next price follows from the amount sent. There is no refund.
- The coins bought go to `0x000000000000000000000000000000000000dEaD`.
- Supported coins were launched by the OKPad V1.5 or V1.6 factory and are paired with OKB, with or without the extra tax.
- The contract has no owner, fee, prize, randomness, pause or upgrade. Nobody can change anything after deployment.

Where the OKB goes:

| Coin | Path of the OKB |
| --- | --- |
| No extra tax | All of it goes into the coin's pool. The pool's normal 1% fee applies. |
| With extra tax (up to 5%) | The tax goes to the coin's normal fee split first, the rest into the pool. |

A transaction reverts, and all OKB stays with the sender, if the tile costs more than `maxPrice`, fewer than `minCoinsOut` coins would be burned, the deadline has passed, or the pool has too few coins left to take all of the OKB.

`minCoinsOut` is the only protection against someone moving the pool price first. Set it from a fresh quote.

## War chests

A war chest holds OKB for one coin and spends it on orders signed with an ML-DSA-65 key (FIPS 204), a post-quantum signature scheme.

- Anyone opens a chest for a coin, names a commander by public key, sets the most OKB one order can spend, and adds OKB. Anyone can add more.
- The commander signs orders off chain: tile, OKB to spend, fewest coins to burn, deadline. The commander needs no wallet and no OKB.
- Anyone can submit a signed order and pays its gas.
- OKB leaves a chest in two ways: into the Burn Map for the chest's own coin, or back to the wallet that opened it.
- Only the opener can withdraw or change the commander, at any time.
- OKB added by others belongs to the chest. Its opener can withdraw it, so only add OKB to a chest whose opener you trust.

What an order signs:

```
keccak256(abi.encode(
  keccak256("OKPad Burn Map order v1"),
  chainId, commandContract, chestId, tile, spend, minCoinsOut, nonce, deadline))
```

The message is these 32 bytes, signed with an empty context string. `orderHash` on the contract returns the same value.

- The nonce is the chest's current nonce. Each order runs once and orders run in sequence.
- An order that fails changes nothing and can be submitted again until its deadline.
- `setCommander` raises the nonce by one. A new key stops every order of the old key, for as long as that old key is not set again. With the same key, only the order for the current nonce is cancelled.

The signature is checked by the X Layer precompile at `0x786C617965720000000000000000000000000100`. Only its exact "valid" answer counts. If the precompile is missing or answers anything else, no order runs. Withdrawing does not use it and keeps working.

The order is protected by a post-quantum signature. The opener's wallet, and the transaction that submits an order, are signed the normal way.

## Limits

- **Holders can gain from a burn.** The OKB spent stays in the coin's pool, so someone who sells afterwards can take part of it out, and that can be the person who took the tile. In tests a holder who had bought coins for 1, 20 and 2,500 OKB got about 6%, 61% and 99% of a 1 OKB tile that way. The OKB on a tile is therefore not proof of what it cost the taker.
- **Prices can be pushed up cheaply.** The next price follows from the OKB sent, and most of that OKB can be sold back out in the same transaction. In a test, a coin's fee recipient put 1 OKB on every one of the 100 tiles for a net cost of about 3.7 OKB, and 1,000 OKB on one tile for about 12.4 OKB. Prices then fall back over 24 hours. War chest orders below the new price fail until then.
- **A tile is not property.** It cannot be kept, sold or transferred. Anyone can take it at the current price.
- **No prizes and no income.** The map pays nothing to anyone. A burn does not promise a higher price.
- **Pictures are not checked.** The contract stores addresses only. A site decides what it shows.
- **A lost or stolen commander key is a real loss.** It can spend the whole chest on tiles, one order at a time up to the limit per order. It cannot send OKB elsewhere, but a thief who holds the coin can sell into those purchases. Keep little OKB in a chest, and withdraw or change the commander at once if a key may be lost.
- **`minCoinsOut` matters for orders too.** Whoever submits an order chooses the moment within its deadline. Sign a fresh minimum and a short deadline.
- **Anyone can take the tile first.** An order whose tile became too expensive fails, and the submitter has paid the gas.
- **The opener must be able to receive OKB.** A contract that refuses OKB can open a chest but not withdraw from it.
- **Mistakes are final.** Coins or OKB sent straight to either contract are not counted and cannot be recovered. A plain OKB transfer is refused.
- **Precompile rules belong to the network.** Its gas price is not final according to its documentation.

## Gas

Measured with the repository's compiler settings, from cold storage, without the base cost of a transaction.

| Call | Gas |
| --- | --- |
| `take`, coin without extra tax, its first tile | about 376,000 |
| `take`, coin without extra tax, another free tile | about 249,000 |
| `take`, coin with 5% extra tax, its first tile | about 606,000 |
| `take`, coin with holder dividends and extra tax, its first tile | about 640,000 |
| `tiles(0, 100)`, every tile taken (read only) | about 595,000 |
| `open` a war chest | about 253,000 |
| `execute` an order, coin's first tile, without the signature check | about 517,000 |
| Signature check by the precompile | 9,006 |

The key and signature add about 5,300 bytes of call data to an order.

## Checking and deploying

See [scripts/burn-map](../scripts/burn-map/README.md). The tests are in `contracts/test/addons`:

```bash
cd contracts && forge test --match-path "test/addons/*"
```

`node scripts/rehearsal/burn-map.mjs` runs the whole path on a local chain: deployment, live check, tiles and war chests. With `--keep`, `node scripts/rehearsal/burn-map-page.mjs` then takes tiles through a production build of the page. The signature precompile is emulated there by a real verifier written in Solidity, so these runs prove nothing about X Layer's own precompile.
