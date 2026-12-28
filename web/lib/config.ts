import type { ChainKey } from "./chains";

export const APP_NAME = "OKPad";
export const APP_DOMAIN = "okpad.family";
export const APP_X_HANDLE = "@okpadfamily";
export const APP_SITE_URL = "https://okpad.family";
export const APP_X_URL = "https://x.com/okpadfamily";
export const APP_GITHUB_URL = "https://github.com/Okpadokx/okpad";
export const PRIVY_APP_ID = (process.env.NEXT_PUBLIC_PRIVY_APP_ID === "disabled" ? "" : (process.env.NEXT_PUBLIC_PRIVY_APP_ID || "cmy6itjv901vk0hl9yeyuzvdx")).trim();

export const POOL_FEE = 10_000;
export const CREATOR_BPS = 7000;
export const TREASURY_BPS = 1000;
export const BUYBACK_BPS = 2000;
export const BPS_DENOMINATOR = 10_000;
export const LAUNCH_FEE_OKB = "0.01";
export const DEFAULT_MC_PRESET = 0;
export const MC_PRESETS = [
  { id: 0, label: "32 OKB", okb: 32, note: "Default" },
  { id: 1, label: "100 OKB", okb: 100, note: "Higher" },
  { id: 2, label: "200 OKB", okb: 200, note: "Higher" },
] as const;

export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;

/** Verified X Layer Mainnet 196 deployment. Env vars override these defaults. */
export const MAINNET_DEPLOYMENT = {
  chainId: 196,
  launchpad: "0x404d34F44eE7774d87b2de1F67553b3B94b756bc",
  feeRouter: "0x56DaBe3f35D95770f858eBD23bDAE7aeBda8ce9A",
  lpLocker: "0xF843eB7764B600ed269A7268eAAf5148449ABa79",
  taxRouter: "0x9916b85f6fcf412290fBc3Fd3262d510727da922",
  platformTreasury: "0x3679a78B588e75877017875Da74ea62ea966239A",
  mainToken: ZERO_ADDRESS,
  testToken: "0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F",
  testPool: "0xbDCF0003F88ce0A8a8ed4039f16A9FB4E7e57596",
  testLpNftId: 97322n,
  deployBlock: 79646597n,
} as const;

function envAddress(value: string | undefined, fallback: string): `0x${string}` {
  const next = (value || "").trim();
  return (next || fallback) as `0x${string}`;
}

export const LAUNCHPAD_ADDRESS = envAddress(process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS, MAINNET_DEPLOYMENT.launchpad);
export const FEE_ROUTER_ADDRESS = envAddress(process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS, MAINNET_DEPLOYMENT.feeRouter);
export const LP_LOCKER_ADDRESS = envAddress(process.env.NEXT_PUBLIC_LP_LOCKER_ADDRESS, MAINNET_DEPLOYMENT.lpLocker);
export const TAX_ROUTER_ADDRESS = envAddress(process.env.NEXT_PUBLIC_TAX_ROUTER_ADDRESS, MAINNET_DEPLOYMENT.taxRouter);
export const PLATFORM_TREASURY_ADDRESS = envAddress(
  process.env.NEXT_PUBLIC_PLATFORM_TREASURY_ADDRESS,
  MAINNET_DEPLOYMENT.platformTreasury,
);
export const MAIN_TOKEN_ADDRESS = envAddress(process.env.NEXT_PUBLIC_MAIN_TOKEN_ADDRESS, MAINNET_DEPLOYMENT.mainToken);
export const HOLDER_DIVIDEND_FACTORY_ADDRESS = (
  process.env.NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS || "0x0E5A639F612164c4fA7F4a90400f5Ea50E86a675"
).trim();
export const HOLDER_DIVIDEND_POOL_IMPLEMENTATION = "0xc8d6936f4779cb422c3AD3Bf2a00bD6A1F75E4dC";
export const TEST_TOKEN_ADDRESS = MAINNET_DEPLOYMENT.testToken;
export const TEST_POOL_ADDRESS = MAINNET_DEPLOYMENT.testPool;
export const TEST_LP_NFT_ID = MAINNET_DEPLOYMENT.testLpNftId;

export const DEPLOY_BLOCK = process.env.NEXT_PUBLIC_DEPLOY_BLOCK
  ? BigInt(process.env.NEXT_PUBLIC_DEPLOY_BLOCK)
  : MAINNET_DEPLOYMENT.deployBlock;

export function contractsReady(chainKey: ChainKey = "mainnet"): boolean {
  if (chainKey !== "mainnet") return false;
  return Boolean(LAUNCHPAD_ADDRESS && FEE_ROUTER_ADDRESS);
}

export function mainTokenUnset(address: string | null | undefined = MAIN_TOKEN_ADDRESS): boolean {
  return !address || address.toLowerCase() === ZERO_ADDRESS;
}

export function holderDividendFactoryReady(): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(HOLDER_DIVIDEND_FACTORY_ADDRESS);
}
