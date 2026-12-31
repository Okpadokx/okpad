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
  "0x025ff92ea4ab5d33949b8c6afa0e162bcf2e1cae": "0xcd2d469eeebd5ecb3faf68a0c12cbc941248df4ff90313a49b6a12d5f4a70083",
  // current FeeRouter
  "0x8f8c14014d215ad892454f93cfbb925073b1b8cf": "0xf4e7e81054b0911aafabbc0e31ca384f99714dfb094a5d9d67ef066b2b0966b7",
  // current LpLocker
  "0x25bfb725dff3c0c0ff0c4e0153d7694368bc4d64": "0xce79c9d50d0f2e10695268a599c56de112d1dabda3fe9fd6932f6057600f06fa",
  // current TaxRouter
  "0x060ac19c5f88f92ecd58ffb8ba542e329f8d9e8d": "0x398380cca8e3fea15832881afd82e2fc6a988c740f84a25238ccab9903993aa8",
  // current HolderDividendFactory
  "0xbfca1eeeadbc923364a8c25c7c82288fbd2618b7": "0xa8d9937ffe7f06355453cd37059685607fd66b946878c62ba7e0587f4b66736a",
  // V1.5 factory
  "0xcf454931d8f6bf6cc13dbfff85ff1fc320319529": "0xe6ad8e13324ae43cbd1f7d02b72dd8173b3988a76bfc1b5b30b7d08075e2d428",
  // V1.5 FeeRouter
  "0x029e47a8358a689a7935a9c4ad0ecf54a5b0076a": "0xbac9956678ad6ee6bdf34cc485c4ca83bef6ff4f68caccef91854ca39a0a0222",
  // V1.5 LpLocker
  "0x07fb4ce7d8c3cc34c3b048d4122e86a173f8d060": "0x9eaa9892cdd53e18d473f4cea26d61c6e59519916dd94ee0e0163872becff9dc",
  // V1.5 TaxRouter
  "0xa4e37db99444dda262e6f3ceb5a075b3ac1bd621": "0x7dfc732637d57058e1e0b6d70916a9572aa6f7f140afa7247210345fecc91c6f",
  // V1.5 HolderDividendFactory
  "0x874383527c3d2a4284f0cec661631b8ef2452661": "0x68f7fab642c1004225665dbc0d745679f40d5b9124e4fdf0a6980a1696eaf30a",
  // BurnMap
  "0x049b910db77f70699cd5ee253db8e0bff7b31470": "0x0bde37635466c798d9198e3429af68f0948cfed3b611d4ec7fcd592611e86ef7",
  // BurnMapCommand
  "0x3fc0cde5a34159e0bc19f0f085a23b78c6685469": "0x3377235640cc31e5bfcf73b7423450f02ec09784f8f77df745f5b357ec30308e",
};
