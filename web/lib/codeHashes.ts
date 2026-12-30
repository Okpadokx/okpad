/**
 * keccak256 of the runtime bytecode of every contract the site may send a transaction to, by
 * lower-case address. Written by scripts/pin-code-hashes.mjs, never by hand.
 *
 * Empty means the check is off. Once it holds anything, lib/txGuard.ts refuses every contract that is
 * missing here or whose code differs, and txGuard.test.ts fails until all contracts are covered.
 */
export const PINNED_CODE_HASHES: Readonly<Record<string, `0x${string}`>> = {
};
