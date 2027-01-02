# X launch service

This service launches a coin when someone posts `@okpadfamily launch <name> <TICKER>` and optionally attaches an image. It is **after launch** work and stays off unless `XLAUNCH_ENABLED=on`.

It reuses the off-chain `predictToken` copy and the `0C0C` salt miner. Tests mock the X API. They do not use real X credentials and they do not post.

## Claim path

V1.6 sets `feeRecipient` at launch and cannot change it later. `FeeRouter.claimCreatorFees` pays only `msg.sender`.

No contract change is required for a first version:

1. The launcher wallet is the creator and the `feeRecipient`.
2. Creator fees accrue to that wallet as a pending claim for the X user.
3. The X user links a wallet on okpad.family by signing an `OKPad X launch claim` message that names okpad.family and the time.
4. The claim API saves that link. It reports success only after the save. If storage is missing, it returns an error and no wallet is linked.
5. After the link is saved, the launcher wallet claims the fees and sends them to the linked wallet.

Until the wallet is linked, the share sits with the launcher wallet. That wallet must be treated as custody. A later add-on contract could hold the fees instead. This PR does not add that contract.

## Abuse cases and defenses

| Case | Defense |
|---|---|
| Mention spam | One launch per X user per hour, three per day. Each post id is handled once. |
| Look-alike or banned names | Name and ticker checks reject OKPad impersonation and well-known coins. Ticker must be 1 to 12 letters or digits. Name is at most 32 bytes. |
| Many launches draining gas | The launcher wallet pays the launch fee and gas. A daily spend cap of 0.5 OKB stops further launches. Each launch reserves 0.02 OKB against that cap. |
| Who pays gas | The launcher wallet pays. The X user does not sign a chain transaction to launch. |
| Replay of an old mention | Seen post ids are stored and skipped. |
| Feature left on by mistake | `XLAUNCH_ENABLED` is off unless set to `on`. |

## Tests

```
cd xlaunch && npm ci && npm test
```

The fork test starts anvil against `https://rpc.xlayer.tech` when `anvil` is on `PATH`.
