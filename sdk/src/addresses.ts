export type Address = `0x${string}`;

export const XLAYER_MAINNET_CHAIN_ID = 196 as const;
export const XLAYER_MAINNET_RPC_URL = "https://rpc.xlayer.tech" as const;
export const XLAYER_MAINNET_FALLBACK_RPC_URL = "https://xlayerrpc.okx.com" as const;
export const XLAYER_MAINNET_EXPLORER_URL = "https://www.okx.com/web3/explorer/xlayer" as const;

export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

/** Verified X Layer Mainnet (Chain 196) OKPad protocol deployment. */
export const XLAYER_MAINNET_ADDRESSES = {
  chainId: XLAYER_MAINNET_CHAIN_ID,
  deployBlock: 79_791_453n,
  DirectLaunchFactory: "0xB168b75fb978f0133A414F75a351142eF78Af874" as Address,
  /** Dedicated CREATE2 deployer for LaunchpadToken (swapped to the deployed LaunchpadTokenDeployer on V1.5 release). */
  LaunchpadTokenDeployer: "0xB168b75fb978f0133A414F75a351142eF78Af874" as Address,
  FeeRouter: "0x69C0ddEB1C230f26bDCfb15e9611E7d2e1203fa8" as Address,
  LpLocker: "0x9eBF608FeD22f5C149784Ff2a11a1B62D36fd2Cb" as Address,
  TaxRouter: "0xb88aE7D084ee1369A5b7ec60d62b9004eF2D5D9E" as Address,
  /** Holder Dividends add-on: CREATE2 factory for per-token HolderDividendPool clones (deployed at block 79,791,529). */
  HolderDividendFactory: "0x0C4635D1e3af24586Bd7BEe1Bc1fdE0f1d1705Ca" as Address,
  HolderDividendPoolImplementation: "0xe36c8Bf16a20f5045173524D5b40Ab2f86549B5E" as Address,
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
