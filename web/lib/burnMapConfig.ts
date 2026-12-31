/**
 * The Burn Map contract. This is the only place its address is written. While it is empty, /map, its API,
 * its pictures and every link to it do not exist on the site.
 *
 * When it is filled in: run scripts/pin-code-hashes.mjs --write, then scripts/ci/address-guard.mjs --write.
 */
const LIVE_ADDRESS: string = "";
/** The war chests on top of it (BurnMapCommand). While this is empty, the map works without them. */
const LIVE_COMMAND_ADDRESS: string = "";

/** `next build` sets NODE_ENV to "production" in the built files, so none of the switches below exist there. */
const DEVELOPMENT = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";

function pick(live: string, local: string | undefined): `0x${string}` | null {
  const value = (live || (DEVELOPMENT ? (local ?? "") : "")).trim();
  return /^0x[0-9a-fA-F]{40}$/.test(value) ? (value as `0x${string}`) : null;
}

export const BURN_MAP_ADDRESS = pick(LIVE_ADDRESS, process.env.NEXT_PUBLIC_BURN_MAP_DEV_ADDRESS);

export const BURN_MAP_COMMAND_ADDRESS = BURN_MAP_ADDRESS ? pick(LIVE_COMMAND_ADDRESS, process.env.NEXT_PUBLIC_BURN_MAP_COMMAND_DEV_ADDRESS) : null;

/** Invented coins and captures for working on the page. Labelled as example data wherever it shows. */
export const BURN_MAP_EXAMPLE = DEVELOPMENT && BURN_MAP_ADDRESS === null && process.env.NEXT_PUBLIC_BURN_MAP_EXAMPLE === "1";

export const BURN_MAP_ENABLED = BURN_MAP_ADDRESS !== null || BURN_MAP_EXAMPLE;

export const WAR_CHESTS_ENABLED = BURN_MAP_COMMAND_ADDRESS !== null || BURN_MAP_EXAMPLE;
