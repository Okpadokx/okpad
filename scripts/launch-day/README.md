# Launch-day scripts

Fork rehearsal and a read-only checker for the official OKPad token. Nothing here sends a mainnet transaction.

| Script | Purpose |
| --- | --- |
| `rehearse.mjs` | Anvil fork of X Layer. Impersonates the owner. Launches a main token, dry-runs and locks `setAndLockMainToken`, checks a wrong caller and a second lock revert, trades another coin, then runs the verifier. |
| `verify-main-token.mjs` | Read-only. Checks chain 196, FeeRouter main token and lock, WOKB quote, buyback path, and optionally the site. |

```bash
# Pre-launch, live chain, read-only
node scripts/launch-day/verify-main-token.mjs --rpc https://rpc.xlayer.tech --expect-unset

# Full fork rehearsal (needs Foundry: anvil and cast)
node scripts/launch-day/rehearse.mjs

# After the lock, still read-only
node scripts/launch-day/verify-main-token.mjs --rpc https://rpc.xlayer.tech --token 0x... --site https://okpad.family
```

The ordered checklist is [`docs/launch-day.md`](../../docs/launch-day.md).
