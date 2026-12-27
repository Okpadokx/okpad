export const APP_NAME = "OKPad";
export const APP_DOMAIN = "okpad.family";
export const APP_X_HANDLE = "@okpadfamily";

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

export const LAUNCHPAD_ADDRESS = (process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS || "") as `0x${string}` | "";
export const FEE_ROUTER_ADDRESS = (process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS || "") as `0x${string}` | "";
export const LP_LOCKER_ADDRESS = (process.env.NEXT_PUBLIC_LP_LOCKER_ADDRESS || "") as `0x${string}` | "";
export const TAX_ROUTER_ADDRESS = (process.env.NEXT_PUBLIC_TAX_ROUTER_ADDRESS || "") as `0x${string}` | "";
export const DEPLOY_BLOCK = process.env.NEXT_PUBLIC_DEPLOY_BLOCK
  ? BigInt(process.env.NEXT_PUBLIC_DEPLOY_BLOCK)
  : undefined;

export function contractsReady(): boolean {
  return Boolean(LAUNCHPAD_ADDRESS && FEE_ROUTER_ADDRESS);
}
