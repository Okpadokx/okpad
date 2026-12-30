# Incident Response

What to do when something goes wrong: a stolen key, a hijacked website, a contract exploit, or a fake token. Read [What cannot be stopped](#what-cannot-be-stopped) once before you need it.

**Roles**

- **OWNER**: holds the owner wallet or the Safe, Vercel, GitHub, the domain and the X account. Only the owner signs transactions.
- **HELPER**: anyone technical the owner trusts. Runs read-only checks and prepares commands. Never needs a key.

**Three rules**

1. Nobody asks for a key, seed phrase or remote access during an incident. Anyone who does is part of the attack.
2. Use a clean device. If a key was stolen from a computer, do not type a new key into that computer.
3. Say only what you know. Do not promise refunds, and do not publish details that help the attacker.

## Prepare now

- [ ] A Safe on X Layer with at least 2 of 3 signers on separate devices ([MULTISIG.md](../scripts/v16/MULTISIG.md)). This is what you move ownership to in an emergency.
- [ ] The `Security Watch` workflow running, with `KEEPER_ALERT_WEBHOOK_URL` and `KEEPER_WATCH_KEEPER_ADDRESS` set ([Run the Bot](./run-the-bot.md#security-watch)).
- [ ] [Foundry](https://getfoundry.sh) installed on a clean computer, and the owner wallet available there. Hardware wallet: use `--ledger`. Ordinary wallet: run `cast wallet import okpad-owner --interactive` once, then use `--account okpad-owner`.
- [ ] Two-factor login with an app or a security key (not SMS) on GitHub, Vercel, the domain registrar, X and email. Registrar lock turned on.
- [ ] The messages below saved somewhere that is not the website.

Commands below use these values. Type `bash` first, because other shells (such as the Mac default) split `$WALLET` differently:

```bash
export RPC_URL=https://rpc.xlayer.tech
export MANIFEST=deployments/xlayer-196.json
export FACTORY=$(jq -r .contracts.DirectLaunchFactory $MANIFEST)
export FEE_ROUTER=$(jq -r .contracts.FeeRouter $MANIFEST)
export LP_LOCKER=$(jq -r .contracts.LpLocker $MANIFEST)
export TOKEN_DEPLOYER=$(jq -r .contracts.LaunchpadTokenDeployer $MANIFEST)
export DIV_FACTORY=$(jq -r .contracts.HolderDividendFactory $MANIFEST)
export SAFE=<your Safe address>
export WALLET="--account okpad-owner"     # or: export WALLET="--ledger"
```

Once V1.6 is live, V1.5 still has an owner too. Repeat every ownership step for both versions, with `.previousV1_5.contracts` in place of `.contracts`.

## What cannot be stopped

The contracts have no pause button and cannot be upgraded. That protects users from us, and it also limits what we can do.

| Thing | Can it be stopped? |
| --- | --- |
| Buying and selling a launched token | No. It trades on Uniswap, with or without our website |
| New launches | Yes, by the owner turning quotes off |
| Creator, treasury and dividend claims | No. They always pay the address recorded at launch or deployment |
| Changing a token's fee recipient after a creator loses a key | No. It is fixed at launch |
| Changing the treasury address | No. It is fixed at deployment. A new treasury needs a new deployment |
| Buybacks | Partly. The owner can pause conversion routes and raise the minimum size to 500 OKB |
| Choosing a different main token after it is locked | No |
| Undoing a transaction | No |

## Stolen owner key

Signs: a `Security Watch` alert about ownership, settings, the main token or launches that you did not cause, or transactions you did not send from the owner wallet.

If ownership is already with the timelock, an old owner key has no power over the contracts. If a Safe signer is stolen, see [Stolen Safe signer](#stolen-safe-signer).

### First 5 minutes

**OWNER.** Take ownership away from the stolen key. You are racing the thief, so do not investigate first. Check that `SAFE` is right, then:

```bash
for C in $FEE_ROUTER $FACTORY $LP_LOCKER $TOKEN_DEPLOYER $DIV_FACTORY; do
  cast send $C "transferOwnership(address)" $SAFE --rpc-url $RPC_URL $WALLET
done
```

On V1.5, the first four move at once. `HolderDividendFactory`, and every V1.6 contract, also need the Safe to accept. Do that immediately, because until then the thief can redirect the transfer: in the Safe app open Transaction Builder, and for each contract call `acceptOwnership()`. Put them in one batch.

**HELPER.** Watch the result:

```bash
for C in $FEE_ROUTER $FACTORY $LP_LOCKER $TOKEN_DEPLOYER $DIV_FACTORY; do
  echo "$C $(cast call $C 'owner()(address)' --rpc-url $RPC_URL)"
done
```

**Last resort.** If you have no Safe, or the thief keeps redirecting the transfer, the owner can remove the power for everyone:

```bash
cast send <contract> "renounceOwnership()" --rpc-url $RPC_URL $WALLET
```

This takes effect at once and can never be undone. Settings freeze as they are. On `FeeRouter`, if the main token is not set yet, buybacks can then never start and their share stays in the contract.

### First 15 minutes

- **OWNER:** move everything else out of the stolen wallet (OKB, tokens, NFTs) to a new wallet. Cancel its token approvals.
- **HELPER:** list what the thief changed. The alerts contain every setting and transaction. Check the main token and the quotes first:

  ```bash
  cast call $FEE_ROUTER "mainToken()(address)" --rpc-url $RPC_URL
  cast call $FACTORY "launchFeeOKB()(uint256)" --rpc-url $RPC_URL
  ```

- **OWNER:** if a quote you do not recognise was added, turn it off. If settings of a known quote were changed, turn new launches off until they are restored ([Turn quotes off or on](./go-live-v1-6.md#turn-quotes-off-or-on)).
- **OWNER:** post message A.

### First 60 minutes

- Put the correct settings back from the Safe, and compare them with `deployments/xlayer-196-quotes.json`.
- If the thief already owns the contracts, they cannot be taken back. Take the launch page offline, plan a new deployment, and post message B.
- Find out how the key leaked. Until you know, treat every key and login used on that computer as stolen.
- Run `Security Watch` by hand (GitHub, Actions, Security Watch, Run workflow) and read the whole log.

### Stolen Safe signer

One signer cannot act alone in a 2-of-3 Safe. **OWNER:** in the Safe app, Settings, Owners, replace the stolen signer today. **HELPER:** look for operations waiting in the timelock that nobody recognises. The Safe can cancel one with `cancel(bytes32)` on the timelock, using the operation id from the `CallScheduled` event.

## Stolen keeper key

The keeper has no special rights. The thief gets the OKB in that wallet and nothing else: every function the keeper calls is open to everyone.

- **5 minutes, OWNER:** send the remaining OKB out of the keeper wallet. Stop the bot: GitHub, Actions, Dividend Keeper, the `...` menu, Disable workflow. Or run `gh workflow disable dividend-keeper.yml`.
- **15 minutes, OWNER:** make a new wallet on a clean device. In GitHub, Settings, Environments, `keeper`, replace the secret `OKPAD_KEEPER_PRIVATE_KEY`. Replace the repository secret of the same name too, or delete it. Update the variable `KEEPER_WATCH_KEEPER_ADDRESS`.
- **60 minutes, OWNER:** send the new wallet a small amount of gas money and enable the workflow again. If the key leaked through GitHub, treat it as a stolen GitHub login: change the password, sign out all sessions, remove unknown keys, tokens and apps, and review recent commits and workflow changes. **HELPER:** check that the next run succeeds.

Dividends keep adding up while the bot is off, and holders can claim themselves. A message is only needed if payouts are late (message C).

## Hijacked website or domain

This is the most dangerous case for users, because a fake page can ask their wallet to approve anything. The contracts are not affected.

Signs: the site looks different, asks for a seed phrase, or a wallet shows a contract address that is not in [Contracts](./contracts.md).

### First 5 minutes

- **OWNER:** post message D on X and pin it. Do this before you fix anything.
- **OWNER:** if the site itself was changed, open Vercel, the project, Deployments, choose the last good deployment and select Instant Rollback.
- **OWNER:** if the domain points somewhere else, log in to the registrar, restore the nameservers and records, turn on registrar lock, and call the registrar's support.

### First 15 minutes

- **OWNER:** in Vercel, sign out other sessions, remove unknown team members and tokens, and check the project's domains and environment variables. Do the same in GitHub and at the registrar.
- **HELPER:** check where the domain points and compare it with the values shown in Vercel, project, Settings, Domains:

  ```bash
  dig +short okpad.family A; dig +short okpad.family NS
  ```

- **HELPER:** record the attacker's contract and wallet addresses. Report the page to Google Safe Browsing, to wallet makers, and to the attacker's host.

### First 60 minutes

- **OWNER:** replace every secret the site used. Merge nothing until the cause is known.
- **HELPER:** run `node scripts/verify-production.mjs`, then connect an empty wallet and check the addresses it is asked to approve.
- Post message E when the site is safe. DNS changes can take up to 48 hours to reach everyone, so say so.

If the X account is hijacked as well, use the GitHub repository's README and any other channel you control.

## Contract exploit

Signs: a `shortfall` alert (a contract holds less than it owes), large unexplained fee movements, or a report from a researcher.

### First 5 minutes

- **HELPER:** confirm it. Open the transaction from the alert on the explorer and check the balances yourself. One RPC server can be wrong, so ask a second one: `--rpc-url https://xlayerrpc.okx.com`.
- **OWNER:** if it is real, turn all quotes off so nobody launches into it ([Turn quotes off or on](./go-live-v1-6.md#turn-quotes-off-or-on)). If a timelock owns the contracts, this takes the full delay, so hide the launch page first.
- **OWNER:** post message F.

### First 15 minutes

- **OWNER:** if `FeeRouter` is affected, tell creators to claim now. Anyone can move the treasury share to the treasury:

  ```bash
  cast send $FEE_ROUTER "claimTreasuryFees()" --rpc-url $RPC_URL $WALLET
  ```

- **OWNER:** if buybacks are affected, slow them to a stop. This only pauses pots under 500 OKB:

  ```bash
  cast send $FEE_ROUTER "setBuybackSchedule(uint32,uint32,uint256,uint256)" \
    86400 2592000 500000000000000000000 500000000000000000000 --rpc-url $RPC_URL $WALLET
  ```

- **HELPER:** write down the attacker's addresses, transactions and blocks. Contact the OKX and X Layer teams, and exchanges the money moves to.

### First 60 minutes

- **HELPER:** work out exactly who lost what, from the chain.
- Get outside help from an auditor or an incident-response group before publishing the cause.
- A fix always means a new deployment. Old tokens stay on the old contracts.
- Post an update at least every two hours, even if it is short.

## Fake token

Anyone can launch a token with our name. It cannot be removed from the chain.

- **5 minutes, HELPER:** confirm the address is not ours. OKPad's official token, if there is one, is the one `mainToken()` returns:

  ```bash
  cast call $FEE_ROUTER "mainToken()(address)" --rpc-url $RPC_URL
  ```

  If it returns the zero address, there is no official token.
- **15 minutes, OWNER:** post message G. **HELPER:** check that the website hides the token. If it does not, add the address to `KNOWN_IMPERSONATION_TOKENS` in `web/lib/impersonation.ts`.
- **60 minutes, OWNER:** report the token to the OKX explorer and report fake X accounts. **HELPER:** record it under `docs/incidents/`, as in the [OKP case](./incidents/2026-12-29-okp-impersonation.md).

## Other keys

- **Treasury wallet stolen.** The treasury address can never be changed, so 10% of all fees and every launch fee keep going to the stolen wallet. Turn new launches off and plan a new deployment. To avoid this, make the treasury a Safe before deploying V1.6.
- **Creator's wallet stolen.** The thief gets the unclaimed fees and all future fees of that creator's tokens. We cannot change or freeze it. Creators should use a Safe as fee recipient. Holders and liquidity are not affected.

## Messages to post

Replace the parts in brackets. Post from the official X account and pin it.

**A. Owner key, contained**

> Security notice: one of OKPad's admin wallets was compromised at [time] UTC. We have moved control to a multisig. Trading and claims work as normal. We are checking every setting and will post the results here by [time]. We will never DM you or ask for your seed phrase.

**B. Owner key, control lost**

> Security notice: an attacker controls the admin wallet of OKPad's contracts. Please do NOT launch new tokens on OKPad until we say so. Existing tokens trade on Uniswap as before. Creators: claim your fees now. We are preparing new contracts. Next update at [time] UTC.

**C. Payouts late**

> Automatic holder payouts are delayed while we replace the payout bot. Your rewards keep adding up on-chain, and you can claim them yourself from the token page. Expected back: [time] UTC.

**D. Website or domain hijacked**

> URGENT: do NOT use okpad.family or connect your wallet to it. The site has been compromised. If you signed anything there after [time] UTC, revoke approvals now and move your funds to a new wallet. The contracts and liquidity are not affected. Updates only from this account.

**E. Website safe again**

> okpad.family is back under our control and safe to use since [time] UTC. Some networks may show the old page for up to 48 hours: if anything asks for a seed phrase, close it. If you signed something between [time] and [time] UTC, revoke those approvals. What happened: [link].

**F. Contract problem**

> We are investigating a problem with OKPad's [contract]. New launches are paused. What we know: [one sentence]. What to do: [creators, claim your fees / nothing for now]. Next update at [time] UTC. Beware of fake refund links. We will not DM you.

**G. Fake token**

> Warning: the token [name] ([ticker]) at [address] is NOT from OKPad. [OKPad has no official token. / The only official token is [address].] Anyone can copy a name, so always check the address.
