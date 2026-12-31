# Trade a token

Trade lets a user open a token page and see the market. Verification opens a known public token page on the running app.

## Sub-features

- `trade-open` opens `/token/<address>` for a listed token.
- `trade-tabs` shows the token page without a console crash.

## How to get to it (user POV)

- Choose a token from Explore.
- Open `/token/<address>`.

## Driving it with verify-okpad

Preconditions:

- The app from this run is up.
- A live token address from the current manifest is known.

- **Open token.** Visit `/token/<address>` on the local app. The page renders.
- **Proof.** Screenshot the token page.

## Gotchas

- A local-fork launch is not on the public token list. Use a manifest token for this page, or open the fork token only after pointing every read at the fork.
