export type Address = `0x${string}`;

export const XLAYER_MAINNET_CHAIN_ID = 196 as const;
export const XLAYER_MAINNET_RPC_URL = "https://rpc.xlayer.tech" as const;
export const XLAYER_MAINNET_FALLBACK_RPC_URL = "https://xlayerrpc.okx.com" as const;
export const XLAYER_MAINNET_EXPLORER_URL = "https://www.okx.com/web3/explorer/xlayer" as const;

export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

/** Verified X Layer Mainnet (Chain 196) OKPad protocol deployment. */
export const XLAYER_MAINNET_ADDRESSES = {
  chainId: XLAYER_MAINNET_CHAIN_ID,
  deployBlock: 79_809_137n,
  DirectLaunchFactory: "0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529" as Address,
  /** Dedicated CREATE2 deployer for LaunchpadToken (swapped to the deployed LaunchpadTokenDeployer on V1.5 release). */
  LaunchpadTokenDeployer: "0x956ff6aa7Db48dc06E671Ca07fa48E7539A12189" as Address,
  FeeRouter: "0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a" as Address,
  LpLocker: "0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060" as Address,
  TaxRouter: "0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621" as Address,
  /** Holder Dividends add-on: CREATE2 factory for per-token HolderDividendPool clones (deployed at block 79,809,277). */
  HolderDividendFactory: "0x874383527c3d2a4284F0CeC661631B8ef2452661" as Address,
  HolderDividendPoolImplementation: "0xFA7d22B5df7Da9250552715D381dcBd3F4710a33" as Address,
  PLATFORM_TREASURY: "0x3679a78B588e75877017875Da74ea62ea966239A" as Address,
  /** Platform main token is intentionally unset until locked via one-shot setAndLockMainToken(). */
  mainToken: null as Address | null,
  /** Uniswap V3 & canonical infrastructure on X Layer Mainnet (196). */
  WOKB: "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address,
  USDC: "0xB6CEceAB302E2E4948951eE7843FC24E92933061" as Address,
  USDG: "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8" as Address,
  UniswapV3Factory: "0x4B2ab38DBF28D31D467aA8993f6c2585981D6804" as Address,
  NonfungiblePositionManager: "0x315e413A11AB0df498eF83873012430ca36638Ae" as Address,
  SwapRouter02: "0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA" as Address,
  QuoterV2: "0xD1b797D92d87B688193A2B976eFc8D577D204343" as Address,
  Multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11" as Address,
} as const;

export function explorerAddressUrl(address: string): string {
  return `${XLAYER_MAINNET_EXPLORER_URL}/address/${address}`;
}

export function explorerTxUrl(txHash: string): string {
  return `${XLAYER_MAINNET_EXPLORER_URL}/tx/${txHash}`;
}

export function explorerTokenUrl(tokenAddress: string): string {
  return `${XLAYER_MAINNET_EXPLORER_URL}/token/${tokenAddress}`;
}
