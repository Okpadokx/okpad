# Launch a token

Launch lets a creator open the launch page, connect a wallet, and create a fixed-supply token whose liquidity is locked. Verification proves the page a user sees and that the live factory can launch on a local fork.

## Sub-features

- `launch-open` opens `/?tab=launch`.
- `launch-connect` shows the connect-wallet step when no wallet is connected.
- `launch-fork` launches one token on the local fork and reads a successful receipt.

## How to get to it (user POV)

- Open `/?tab=launch`.
- Choose **Launch** in the app sections.
- Choose **Launch a token** from Explore.

## Driving it with verify-okpad

Preconditions:

- `launch` has finished and `doctor` reports the local fork and the app up.
- No real wallet is connected.

- **Open launch.** Run `node .cursor/skills/verify-okpad/scripts/control.mjs drive-launch`. The heading `Launch a token` is visible, and the page says `Connect a wallet to launch your token`.
- **Launch on the fork.** Run `node .cursor/skills/verify-okpad/scripts/control.mjs fork-launch`. The receipt status is success.
- **Proof.** Keep `launch-connect.png`, `launch-connect.txt`, and `fork-launch.json`.

## Gotchas

- With no wallet, the form fields are hidden. That is the current user path, not a missing page.
- A token launched only on the local fork will not appear on the public site.
- Do not paste a real private key into the environment.
