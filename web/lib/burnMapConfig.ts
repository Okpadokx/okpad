/**
 * The Burn Map contract. This is the only place its address is written for the site. If it is emptied, /map, its API,
 * its pictures and every link to it are gone from the site.
 *
 * When it changes: run scripts/pin-code-hashes.mjs --write, then scripts/ci/address-guard.mjs --write.
 */
const LIVE_ADDRESS: string = "0x049b910DB77F70699cD5Ee253db8e0bFF7b31470";
/** The war chests on top of it (BurnMapCommand). While this is empty, the map works without them. */
const LIVE_COMMAND_ADDRESS: string = "0x3FC0cdE5A34159E0bC19F0f085a23B78C6685469";

/** `next build` sets NODE_ENV to "production" in the built files, so none of the switches below exist there. */
const DEVELOPMENT = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";

function pick(live: string, local: string | undefined): `0x${string}` | null {
  const value = ((DEVELOPMENT && local) || live).trim();
  return /^0x[0-9a-fA-F]{40}$/.test(value) ? (value as `0x${string}`) : null;
}

/** Invented coins and captures for working on the page. Labelled as example data wherever it shows. */
export const BURN_MAP_EXAMPLE = DEVELOPMENT && !process.env.NEXT_PUBLIC_BURN_MAP_DEV_ADDRESS && process.env.NEXT_PUBLIC_BURN_MAP_EXAMPLE === "1";

export const BURN_MAP_ADDRESS = BURN_MAP_EXAMPLE ? null : pick(LIVE_ADDRESS, process.env.NEXT_PUBLIC_BURN_MAP_DEV_ADDRESS);

export const BURN_MAP_COMMAND_ADDRESS = BURN_MAP_ADDRESS ? pick(LIVE_COMMAND_ADDRESS, process.env.NEXT_PUBLIC_BURN_MAP_COMMAND_DEV_ADDRESS) : null;

export const BURN_MAP_ENABLED = BURN_MAP_ADDRESS !== null || BURN_MAP_EXAMPLE;

export const WAR_CHESTS_ENABLED = BURN_MAP_COMMAND_ADDRESS !== null || BURN_MAP_EXAMPLE;
