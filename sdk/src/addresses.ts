export type Address = `0x${string}`;

export const XLAYER_MAINNET_CHAIN_ID = 196 as const;
export const XLAYER_MAINNET_RPC_URL = "https://rpc.xlayer.tech" as const;
export const XLAYER_MAINNET_FALLBACK_RPC_URL = "https://xlayerrpc.okx.com" as const;
export const XLAYER_MAINNET_EXPLORER_URL = "https://www.okx.com/web3/explorer/xlayer" as const;

export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

/** Verified X Layer Mainnet (Chain 196) OKPad protocol deployment. */
export const XLAYER_MAINNET_ADDRESSES = {
  chainId: XLAYER_MAINNET_CHAIN_ID,
  deployBlock: 79_733_501n,
  DirectLaunchFactory: "0x6312F9f362d13fc18b1CD38ADECf451175b55b74" as Address,
  FeeRouter: "0x29AF442e4B6Eb624B5D32e96aC6c76C7dC911a87" as Address,
  LpLocker: "0xA4863CAFbD7B000920481DE217A37bF024D1AD30" as Address,
  TaxRouter: "0xB3F5400D5AF6Ae431D3a4783f34eC7b24Ad2b3Ed" as Address,
  /** Holder Dividends add-on: CREATE2 factory for per-token HolderDividendPool clones (deployed at block 79,733,621). */
  HolderDividendFactory: "0x55E83fdbEc49Ed22a901C843b3c66f888568F91b" as Address,
  HolderDividendPoolImplementation: "0x0d640057570704Df3258E54C72049e12C2CACe59" as Address,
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
