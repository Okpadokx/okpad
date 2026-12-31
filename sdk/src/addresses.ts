export type Address = `0x${string}`;

export const XLAYER_MAINNET_CHAIN_ID = 196 as const;
export const XLAYER_MAINNET_RPC_URL = "https://rpc.xlayer.tech" as const;
export const XLAYER_MAINNET_FALLBACK_RPC_URL = "https://xlayerrpc.okx.com" as const;
export const XLAYER_MAINNET_EXPLORER_URL = "https://www.okx.com/web3/explorer/xlayer" as const;

export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

/** Verified X Layer Mainnet (Chain 196) OKPad protocol deployment. */
export const XLAYER_MAINNET_ADDRESSES = {
  chainId: XLAYER_MAINNET_CHAIN_ID,
  deployBlock: 79_879_987n,
  DirectLaunchFactory: "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe" as Address,
  /** Dedicated CREATE2 deployer for LaunchpadToken (the deployed V1.6 LaunchpadTokenDeployer). */
  LaunchpadTokenDeployer: "0x04dC30216042379926887F1B29beFF071c891233" as Address,
  FeeRouter: "0x8F8C14014d215aD892454F93cfbb925073b1B8cF" as Address,
  LpLocker: "0x25bFb725DfF3C0c0FF0c4E0153d7694368bc4d64" as Address,
  TaxRouter: "0x060AC19C5F88f92Ecd58ffB8Ba542e329F8d9E8D" as Address,
  /** Holder Dividends add-on: CREATE2 factory for per-token HolderDividendPool clones (deployed at block 79,880,000). */
  HolderDividendFactory: "0xbfcA1EEeadbc923364A8c25C7c82288FBD2618B7" as Address,
  HolderDividendPoolImplementation: "0x8d55832CC5499a4dB0733f3637fe1b66B9EEd173" as Address,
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
