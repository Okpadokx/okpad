import { getAddress, type Address, type PublicClient } from "viem";
import { XLAYER_MAINNET_ADDRESSES, ZERO_ADDRESS } from "./addresses.js";
import { createOkpadPublicClient } from "./client.js";

/**
 * Two-step ownership (OpenZeppelin Ownable2Step), used by every ownable OKPad V1.6 contract:
 * DirectLaunchFactory, FeeRouter, LpLocker, LaunchpadTokenDeployer, HolderDividendFactory and ReferralVault.
 *
 * A handoff takes two transactions:
 *   1. the current owner calls transferOwnership(newOwner), which only sets pendingOwner and emits
 *      OwnershipTransferStarted; owner() does not change yet;
 *   2. newOwner calls acceptOwnership(), which sets owner() and clears pendingOwner.
 * On V1.5, DirectLaunchFactory, FeeRouter, LpLocker and LaunchpadTokenDeployer were single-step Ownable
 * (transferOwnership changed owner() immediately) and have no pendingOwner().
 */
export const ownable2StepAbi = [
  { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "pendingOwner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "acceptOwnership", stateMutability: "nonpayable", inputs: [], outputs: [] },
  {
    type: "function",
    name: "transferOwnership",
    stateMutability: "nonpayable",
    inputs: [{ name: "newOwner", type: "address" }],
    outputs: [],
  },
  {
    type: "event",
    name: "OwnershipTransferStarted",
    inputs: [
      { name: "previousOwner", type: "address", indexed: true },
      { name: "newOwner", type: "address", indexed: true },
    ],
  },
  {
    type: "event",
    name: "OwnershipTransferred",
    inputs: [
      { name: "previousOwner", type: "address", indexed: true },
      { name: "newOwner", type: "address", indexed: true },
    ],
  },
] as const;

export type OwnableContractName =
  | "DirectLaunchFactory"
  | "FeeRouter"
  | "LpLocker"
  | "LaunchpadTokenDeployer"
  | "HolderDividendFactory";

export interface OwnershipState {
  readonly contract: OwnableContractName | null;
  readonly address: Address;
  readonly owner: Address | null;
  /** True when the contract exposes pendingOwner() (Ownable2Step). False for single-step Ownable (V1.5 core contracts). */
  readonly twoStep: boolean;
  /** Proposed new owner waiting to call acceptOwnership(), or null when none is pending or the contract is single-step. */
  readonly pendingOwner: Address | null;
  /** True when a two-step handoff has started and is waiting for acceptOwnership(). */
  readonly transferPending: boolean;
}

export interface OwnershipReadOptions {
  client?: PublicClient;
  rpcUrl?: string;
}

/** Read owner() and, when available, pendingOwner() of one ownable contract. */
export async function getOwnershipState(
  address: Address,
  options?: OwnershipReadOptions & { contract?: OwnableContractName },
): Promise<OwnershipState> {
  const client = options?.client ?? createOkpadPublicClient(options?.rpcUrl);
  const target = getAddress(address);
  const contract = options?.contract ?? null;
  let owner: Address | null = null;
  try {
    owner = getAddress(await client.readContract({ address: target, abi: ownable2StepAbi, functionName: "owner" }));
  } catch {
    owner = null;
  }
  try {
    const pending = getAddress(
      await client.readContract({ address: target, abi: ownable2StepAbi, functionName: "pendingOwner" }),
    );
    return {
      contract,
      address: target,
      owner,
      twoStep: true,
      pendingOwner: pending,
      transferPending: pending.toLowerCase() !== ZERO_ADDRESS.toLowerCase(),
    };
  } catch {
    return { contract, address: target, owner, twoStep: false, pendingOwner: null, transferPending: false };
  }
}

/** Read the ownership state of the five ownable protocol contracts in XLAYER_MAINNET_ADDRESSES. */
export async function getProtocolOwnership(options?: OwnershipReadOptions): Promise<OwnershipState[]> {
  const client = options?.client ?? createOkpadPublicClient(options?.rpcUrl);
  const targets: [OwnableContractName, Address][] = [
    ["DirectLaunchFactory", XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory],
    ["FeeRouter", XLAYER_MAINNET_ADDRESSES.FeeRouter],
    ["LpLocker", XLAYER_MAINNET_ADDRESSES.LpLocker],
    ["LaunchpadTokenDeployer", XLAYER_MAINNET_ADDRESSES.LaunchpadTokenDeployer],
    ["HolderDividendFactory", XLAYER_MAINNET_ADDRESSES.HolderDividendFactory],
  ];
  return Promise.all(targets.map(([contract, address]) => getOwnershipState(address, { client, contract })));
}
