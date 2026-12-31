# Explore tokens

Explore is the home list of public tokens. A user opens the site and sees the Explore tab.

## Sub-features

- `explore-open` loads `/`.
- `explore-launch-link` offers a path to launch.

## How to get to it (user POV)

- Open `/`.
- Choose **Explore** in the app sections.

## Driving it with verify-okpad

Preconditions:

- The app from this run is up.

- **Open home.** Visit `http://127.0.0.1:3010/`. The Explore tab is available.
- **Proof.** Screenshot the home page with the OKPad heading or Explore tab visible.

## Gotchas

- The first snapshot can fall back if the local fork RPC is slow. Wait for the page, then capture.
