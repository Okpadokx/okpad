/**
 * keccak256 of the runtime bytecode of every contract the site may send a transaction to, by
 * lower-case address. Written by scripts/pin-code-hashes.mjs, never by hand.
 *
 * Empty means the check is off. Once it holds anything, lib/txGuard.ts refuses every contract that is
 * missing here or whose code differs, and txGuard.test.ts fails until all contracts are covered.
 */
export const PINNED_CODE_HASHES: Readonly<Record<string, `0x${string}`>> = {
  // Uniswap SwapRouter02
  "0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca": "0x83ee2f04768ca84e762b139bf36844bf7efbd75b3c7cc898705169eacb9d5102",
  // current factory
  "0xcf454931d8f6bf6cc13dbfff85ff1fc320319529": "0xe6ad8e13324ae43cbd1f7d02b72dd8173b3988a76bfc1b5b30b7d08075e2d428",
  // current FeeRouter
  "0x029e47a8358a689a7935a9c4ad0ecf54a5b0076a": "0xbac9956678ad6ee6bdf34cc485c4ca83bef6ff4f68caccef91854ca39a0a0222",
  // current LpLocker
  "0x07fb4ce7d8c3cc34c3b048d4122e86a173f8d060": "0x9eaa9892cdd53e18d473f4cea26d61c6e59519916dd94ee0e0163872becff9dc",
  // current TaxRouter
  "0xa4e37db99444dda262e6f3ceb5a075b3ac1bd621": "0x7dfc732637d57058e1e0b6d70916a9572aa6f7f140afa7247210345fecc91c6f",
  // current HolderDividendFactory
  "0x874383527c3d2a4284f0cec661631b8ef2452661": "0x68f7fab642c1004225665dbc0d745679f40d5b9124e4fdf0a6980a1696eaf30a",
};
