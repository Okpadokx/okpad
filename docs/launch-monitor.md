# Launch monitor

Free, read-only checks for launch day. No private key and no paid service.

The scheduled workflow [`.github/workflows/launch-monitor.yml`](../.github/workflows/launch-monitor.yml) runs every 10 minutes on `main`. The same checks run locally:

```bash
node scripts/launch-monitor.mjs
```

## What it checks

- `https://okpad.family` returns HTML that mentions OKPad.
- `/api/snapshot?chain=mainnet`, `/api/site-status`, `/api/metrics?chain=mainnet`, and `/api/search?q=ok` return HTTP 200 and sane JSON.
- `https://rpc.xlayer.tech` and `https://xlayerrpc.okx.com` report chain 196 and a current block.
- V1.6 `FeeRouter` `0x8F8C14014d215aD892454F93cfbb925073b1B8cF` has bytecode, and `owner()` and `platformTreasury()` answer.
- Keeper `0xCAFeE20bDAa14bF896edcecE97C63b22F0eCddEd` sent a transaction in the last 12 hours, and its balance is at least the 0.0005 OKB gas reserve. A higher balance is fine and never alerts.

The keeper ticks about every 15 minutes and only sends when a payout, fee collect, or buyback is due, so a quiet stretch of a few hours is normal.

## Alerts

On failure the workflow opens or updates one GitHub issue labeled `monitor`. Later failures edit that same issue. When every check passes again, the issue is closed. Duplicate open `monitor` issues are closed.

The check job can only read the repository. The alert job can write issues and holds no key.

GitHub can start scheduled runs late, so this is a smoke alarm. What to do about a real incident: [Incident Response](./incident-response.md).
