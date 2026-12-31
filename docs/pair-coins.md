# Pair coins

A new coin can be paired with another OKPad coin, in place of OKB, a stablecoin or a stock. People buy it with that coin (the pair coin), and its creator fees are paid in it.

**A coin like this is priced in the pair coin. If the pair coin falls, its dollar value falls too.** The launch form and the token page both say so.

The feature is off while the list in [`web/lib/pairCoins.ts`](../web/lib/pairCoins.ts) is empty. It works on the V1.6 contracts only. V1.5 never takes pair coins.

## Which coins can be a pair

The owner approves each coin by hand. [`scripts/v16/pair-coin.mjs`](../scripts/v16/pair-coin.mjs) first checks these rules and refuses a coin that fails one.

| Rule | Why |
| --- | --- |
| Launched by the V1.6 factory | Its pool is locked and its token has no owner, pause or transfer tax. |
| Paired directly with OKB, USDC, USDG or USDT0 | One step only. A coin priced in a coin priced in a coin would add up the risk of each, and could not have a buyback route of its own. |
| No extra tax, no holder payouts | The new coin's pool and contracts hold the pair coin. Taxed routes and payout rounds would treat them as traders and holders. |
| 18 decimals | The site and the presets count in 18 decimals. |
| At least $20,000 of OKB or stablecoin in its locked position | A $500 trade then moves the pair coin's price by about 4%, and doubling the price takes more than $9,000. Only the locked position counts, because other liquidity can leave at any time. |
| Launched at least 7 days ago | A full week of trading, and longer than the 48 hours a buyback route needs. |
| 30 minutes of price history | The same window `FeeRouter` averages over before it converts a buyback share. |
| Price now within 10% of the 30 minute average | A coin in the middle of a spike would get wrong start sizes. |
| Plain name and ticker that copy nothing | The ticker is shown as a currency. It must not read like a dollar, a stock, a known coin, an earlier OKPad coin or OKPad itself. |
| Not hidden on OKPad | A hidden coin must not come back as a pair. |

Passing is not a recommendation. The tool also prints how much the creator still holds.

## Listing a coin (owner)

The tool only reads until `--execute` is given. Sending also needs `--approve <TICKER>` and the owner's key in `XLAYER_DEPLOYER_PRIVATE_KEY`.

~~~bash
node scripts/v16/pair-coin.mjs <coin>                                       # check the rules, print the calls
node scripts/v16/pair-coin.mjs <coin> --list --execute --approve <TICKER>   # setQuote and the route proposal
node scripts/v16/pair-coin.mjs <coin> --write-list                          # add it to the site's and the SDK's list
node scripts/ci/address-guard.mjs --write                                   # after checking the address on the explorer
~~~

Then publish the site. At least 48 hours later:

~~~bash
node scripts/v16/pair-coin.mjs <coin> --finish-route --execute --approve <TICKER>
~~~

Look at every pair coin regularly with `--status`. It warns when the locked depth is under the limit, or when the price has moved so far that the start sizes no longer mean about $3,000. To refresh the start sizes, run `--list`, `--write-list` and publish again. Until the new site is live, the site stops offering the coin, because its list and the contract disagree.

To stop new launches with a coin:

~~~bash
node scripts/v16/pair-coin.mjs <coin> --off --execute --approve <TICKER>
~~~

Never remove a row from the list. Coins that use the pair still need its name, price and trade route.

## Numbers the tool sets

- **Start sizes:** about $3,000, then 100/32 and 200/32 of that, like the other pairs. They use the 30 minute average, not the price now.
- **Buyback route:** through the coin's own 1% pool to OKB, or to its stablecoin and on through that stablecoin's route. Each conversion sells between about $5 and $100 and stops when the price is more than 5% from the average. Without a route the 20% buyback share waits in `FeeRouter`.

## How the site handles it

- **Trading with OKB** goes through every pool on the way in one swap: two pools for a pair coin paired with OKB, three for one paired with a stablecoin. The price impact counts all of them, and a trade that one of the pools cannot take in full is stopped before the wallet opens.
- **Dollar amounts** are marked with `~`. They use the lower of the pair coin's price now and its average over up to 30 minutes, so a short spike does not lift them, and a fall shows at once. With under $1,000 in the pair coin's pool, or no history, there is no dollar amount and the site shows the pair coin instead.
- **The first buy** inside a launch is paid in the pair coin. The launch must return at least 95% of the share the page shows.
- **Before a launch or its approval** the site asks X Layer whether the contract takes the coin, with exactly the start sizes in the list, and who launched the coin. Any difference stops the request.
- **If a pair coin is hidden later**, it leaves the launch form, and the pages of coins that use it say so.

## Risks

- The pair coin's pool can be thin. Its price can be moved by one trade, and selling the new coin for OKB also sells the pair coin.
- The price of the new coin in the pair coin does not change when the pair coin's own pool moves. Its dollar value does.
- Someone who holds the price up for the whole average window does lift the dollar amounts shown. On a pool that trades almost every second the window can be as short as 4 minutes, because the pool remembers a fixed number of prices.
- Charts and 24 hour volume can come from an outside data source that prices the pair coin its own way, so they can differ from the amounts on the page.

Tests: [`contracts/test/V1_6PairCoins.t.sol`](../contracts/test/V1_6PairCoins.t.sol), `web/lib/__tests__/pairCoins.test.ts`, `web/test/pairCoinTool.test.mjs` and `keeper/test/pairCoins.test.ts`. `node scripts/rehearsal/pair-coins.mjs` runs the whole path on a local chain.
