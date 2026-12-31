# OKPad verification map

This directory is the maintained source for verifying user-facing OKPad behavior. Read this index, then the matching feature file.

## Baseline preconditions

- Start the app and local fork with `node .cursor/skills/verify-okpad/scripts/control.mjs launch`.
- Point the app at `http://127.0.0.1:8546`, never at a live wallet.
- Run `doctor` and require chain id `0xc4` and HTTP 200 from `/?tab=launch`.
- Never drive an instance that was not started by this verification run.
- Never broadcast to X Layer mainnet.

## Driving conventions

- Start from `/?tab=launch` or `/?tab=explore` unless the feature file says otherwise.
- Prefer headings, button names, and `data-testid` values over CSS position.
- Use the control script for launch, screenshots, fork launch, contract tests, and cleanup.

## Proof and skip reporting

- Capture the action and the resulting state.
- UI proof includes a screenshot with the page heading visible.
- Fork proof includes the transaction receipt.
- Contract proof includes the Foundry summary.
- Report an unreachable path with the command and the unmet precondition.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph. It then uses exactly four H2 sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-okpad`, and `Gotchas`.

## Features

- [Launch a token](./launch-token.md) covers the launch page and a local-fork launch.
- [Explore tokens](./explore.md) covers the home list.
- [Trade a token](./trade-token.md) covers opening a token page.
