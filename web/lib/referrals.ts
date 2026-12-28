import { formatUnits, getAddress, isAddress, type Address } from "viem";
import type { ChainKey } from "./chains";
import { ZERO_ADDRESS } from "./config";
import { getPublicClient } from "./rpc";
import {
  lookupReferralCode,
  normalizeReferralCode,
  validateCustomReferralCode,
} from "./referralCodes";

export {
  extractReferralInput,
  lookupReferralCode,
  normalizeReferralCode,
  readCustomReferralCode,
  validateCustomReferralCode,
} from "./referralCodes";

export const REFERRAL_STORAGE_KEY = "okpad_referrer";
export const REFERRAL_LABEL_STORAGE_KEY = "okpad_referrer_code";
export const REFERRAL_BASE_URL = "https://okpad.family";
const rawVaultAddress = (process.env.NEXT_PUBLIC_REFERRAL_VAULT_ADDRESS || "").trim();

export const REFERRAL_VAULT_ADDRESS: Address | null =
  isAddress(rawVaultAddress) && rawVaultAddress.toLowerCase() !== ZERO_ADDRESS
    ? getAddress(rawVaultAddress)
    : null;

export function referralVaultReady(): boolean {
  return REFERRAL_VAULT_ADDRESS !== null;
}

export const DEFAULT_TRACKED_REFERRAL_TOKENS: ReadonlyArray<{
  address: Address;
  symbol: string;
  decimals: number;
}> = [
  { address: "0xe538905cf8410324e03A5A23C1c177a474D59b2b", symbol: "WOKB", decimals: 18 },
  { address: "0xB6CEceAB302E2E4948951eE7843FC24E92933061", symbol: "USDC", decimals: 6 },
  { address: "0x4ae46a509F6b1D9056937BA4500cb143933D2dc8", symbol: "USDG", decimals: 6 },
  { address: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", symbol: "USDT0", decimals: 6 },
];

export const referralVaultAbi = [
  {
    type: "function",
    name: "referralBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "MAX_REFERRAL_BPS",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "referrerOf",
    stateMutability: "view",
    inputs: [{ name: "trader", type: "address" }],
    outputs: [{ type: "address" }],
  },
  {
    type: "function",
    name: "referralCount",
    stateMutability: "view",
    inputs: [{ name: "referrer", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "claimable",
    stateMutability: "view",
    inputs: [
      { name: "referrer", type: "address" },
      { name: "token", type: "address" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "claimableNative",
    stateMutability: "view",
    inputs: [{ name: "referrer", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "totalEarned",
    stateMutability: "view",
    inputs: [
      { name: "referrer", type: "address" },
      { name: "token", type: "address" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "totalClaimed",
    stateMutability: "view",
    inputs: [
      { name: "referrer", type: "address" },
      { name: "token", type: "address" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "bindReferrer",
    stateMutability: "nonpayable",
    inputs: [{ name: "referrer", type: "address" }],
    outputs: [],
  },
  {
    type: "function",
    name: "claim",
    stateMutability: "nonpayable",
    inputs: [{ name: "token", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "claimNative",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;

export type ReferralAssetBalance = {
  token: Address;
  symbol: string;
  decimals: number;
  isNative: boolean;
  claimable: bigint;
  totalEarned: bigint;
  totalClaimed: bigint;
};

export type OnChainReferralState = {
  vaultAddress: Address;
  referralBps: number;
  maxReferralBps: number;
  boundReferrer: Address | null;
  referralCount: bigint;
  assets: ReferralAssetBalance[];
};

export function normalizeReferrer(raw: string | null | undefined): Address | null {
  const trimmed = (raw || "").trim();
  if (!trimmed || !isAddress(trimmed)) return null;
  const checksummed = getAddress(trimmed);
  if (checksummed.toLowerCase() === ZERO_ADDRESS) return null;
  return checksummed;
}

export function readStoredReferrer(): Address | null {
  if (typeof window === "undefined") return null;
  try {
    return normalizeReferrer(window.localStorage.getItem(REFERRAL_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function storeReferrer(
  raw: string | null | undefined,
  options?: { overwrite?: boolean; selfAddress?: string | null; label?: string | null },
): Address | null {
  const normalized = normalizeReferrer(raw);
  if (!normalized || typeof window === "undefined") return null;
  if (options?.selfAddress && options.selfAddress.toLowerCase() === normalized.toLowerCase()) {
    return null;
  }
  try {
    const existing = readStoredReferrer();
    if (existing && !options?.overwrite) return existing;
    window.localStorage.setItem(REFERRAL_STORAGE_KEY, normalized);
    const label = (options?.label || "").trim();
    if (label && label.toLowerCase() !== normalized.toLowerCase()) {
      window.localStorage.setItem(REFERRAL_LABEL_STORAGE_KEY, label.toLowerCase());
    } else {
      window.localStorage.removeItem(REFERRAL_LABEL_STORAGE_KEY);
    }
    return normalized;
  } catch {
    return normalized;
  }
}

/** The custom code the saved referrer was entered as, if it was entered as a code rather than an address. */
export function readStoredReferrerLabel(): string | null {
  if (typeof window === "undefined") return null;
  try {
    if (!readStoredReferrer()) return null;
    const label = (window.localStorage.getItem(REFERRAL_LABEL_STORAGE_KEY) || "").trim().toLowerCase();
    return label || null;
  } catch {
    return null;
  }
}

export function clearStoredReferrer(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(REFERRAL_STORAGE_KEY);
    window.localStorage.removeItem(REFERRAL_LABEL_STORAGE_KEY);
  } catch {
    // Storage unavailable; nothing to clear.
  }
}

export function readRefParam(search?: string): string | null {
  if (typeof window === "undefined" && search === undefined) return null;
  const query = search ?? window.location.search;
  if (!query) return null;
  try {
    const refParam = new URLSearchParams(query).get("ref");
    const trimmed = (refParam || "").trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

/**
 * Saves a `?ref=` value from the URL (first invite wins; an existing saved referrer is kept).
 * Accepts a wallet address or a custom referral code, which is looked up in the code directory.
 */
export async function captureReferrerFromUrl(search?: string): Promise<Address | null> {
  if (typeof window === "undefined") return null;
  const refParam = readRefParam(search);
  if (!refParam) return readStoredReferrer();
  const existing = readStoredReferrer();
  if (existing) return existing;

  const asAddress = normalizeReferrer(refParam);
  if (asAddress) return storeReferrer(asAddress, { overwrite: false });

  const code = normalizeReferralCode(refParam);
  if (!validateCustomReferralCode(code).ok) return readStoredReferrer();
  const resolved = await lookupReferralCode(code);
  if (!resolved) return readStoredReferrer();
  // Re-check: the user may have entered a referrer manually while the lookup was running.
  if (readStoredReferrer()) return readStoredReferrer();
  return storeReferrer(resolved, { overwrite: false, label: code });
}

export function buildReferralLink(
  referrer: Address,
  baseUrl = REFERRAL_BASE_URL,
  customCode?: string | null,
): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const code = customCode ? normalizeReferralCode(customCode) : "";
  const ref = code && validateCustomReferralCode(code).ok ? code : getAddress(referrer);
  return `${cleanBase}/?ref=${ref}`;
}

export function formatAssetAmount(amount: bigint, decimals: number): string {
  const full = formatUnits(amount, decimals);
  const [whole, frac = ""] = full.split(".");
  if (!frac) return whole;
  const trimmed = frac.slice(0, decimals <= 6 ? 4 : 6).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export async function readOnChainReferralState(
  chainKey: ChainKey,
  account: Address,
): Promise<OnChainReferralState | null> {
  if (!REFERRAL_VAULT_ADDRESS) return null;
  const client = getPublicClient(chainKey);
  const vault = REFERRAL_VAULT_ADDRESS;

  const [referralBpsRaw, maxReferralBpsRaw, boundRaw, countRaw, nativeClaimable, nativeEarned, nativeClaimed] =
    await Promise.all([
      client.readContract({ address: vault, abi: referralVaultAbi, functionName: "referralBps" }),
      client.readContract({ address: vault, abi: referralVaultAbi, functionName: "MAX_REFERRAL_BPS" }),
      client.readContract({ address: vault, abi: referralVaultAbi, functionName: "referrerOf", args: [account] }),
      client.readContract({ address: vault, abi: referralVaultAbi, functionName: "referralCount", args: [account] }),
      client.readContract({ address: vault, abi: referralVaultAbi, functionName: "claimableNative", args: [account] }),
      client.readContract({
        address: vault,
        abi: referralVaultAbi,
        functionName: "totalEarned",
        args: [account, ZERO_ADDRESS as Address],
      }),
      client.readContract({
        address: vault,
        abi: referralVaultAbi,
        functionName: "totalClaimed",
        args: [account, ZERO_ADDRESS as Address],
      }),
    ]);

  const tokenBalances = await Promise.all(
    DEFAULT_TRACKED_REFERRAL_TOKENS.map(async (tok) => {
      const [claimable, totalEarned, totalClaimed] = await Promise.all([
        client.readContract({
          address: vault,
          abi: referralVaultAbi,
          functionName: "claimable",
          args: [account, tok.address],
        }),
        client.readContract({
          address: vault,
          abi: referralVaultAbi,
          functionName: "totalEarned",
          args: [account, tok.address],
        }),
        client.readContract({
          address: vault,
          abi: referralVaultAbi,
          functionName: "totalClaimed",
          args: [account, tok.address],
        }),
      ]);
      return {
        token: tok.address,
        symbol: tok.symbol,
        decimals: tok.decimals,
        isNative: false,
        claimable,
        totalEarned,
        totalClaimed,
      } satisfies ReferralAssetBalance;
    }),
  );

  const boundReferrer = normalizeReferrer(boundRaw);

  return {
    vaultAddress: vault,
    referralBps: Number(referralBpsRaw),
    maxReferralBps: Number(maxReferralBpsRaw),
    boundReferrer,
    referralCount: countRaw,
    assets: [
      {
        token: ZERO_ADDRESS as Address,
        symbol: "OKB",
        decimals: 18,
        isNative: true,
        claimable: nativeClaimable,
        totalEarned: nativeEarned,
        totalClaimed: nativeClaimed,
      },
      ...tokenBalances,
    ],
  };
}
