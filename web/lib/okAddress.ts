/**
 * Off-chain copy of DirectLaunchFactory.predictToken.
 * Reads creatorNonce and the token deployer, caches the init code hash per name and symbol,
 * then computes the CREATE2 address. No contract changes.
 */
import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { LAUNCHPAD_ADDRESS, LAUNCHPAD_TOKEN_CREATION_CODE, LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS } from "./config";
import {
  computeCreate2Address,
  computeDirectLaunchDeploySalt,
  computeLaunchTokenInitCodeHash,
} from "./vanity";

/** Checksummed ending every new OKPad launch looks for. */
export const OK_ADDRESS_SUFFIX = "0C0C";

const PREDICT_ABI = [
  {
    type: "function",
    name: "creatorNonce",
    stateMutability: "view",
    inputs: [{ name: "creator", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "tokenDeployer",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
  {
    type: "function",
    name: "predictToken",
    stateMutability: "view",
    inputs: [
      { name: "creator", type: "address" },
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "salt", type: "bytes32" },
    ],
    outputs: [{ type: "address" }],
  },
] as const;

export type PredictInputs = {
  nonce: bigint;
  deployer: Address;
  initCodeHash: Hex;
};

export type PredictReader = {
  creatorNonce: (creator: Address) => Promise<bigint>;
  tokenDeployer: () => Promise<Address>;
};

const initCodeHashCache = new Map<string, Hex>();

function cacheKey(factory: Address, name: string, symbol: string, creationCode: Hex): string {
  return factory.toLowerCase() + "\n" + name + "\n" + symbol + "\n" + creationCode;
}

/** Init code hash for LaunchpadToken, cached per factory, name and symbol. */
export function cachedLaunchInitCodeHash(
  name: string,
  symbol: string,
  factory: Address = LAUNCHPAD_ADDRESS as Address,
  creationCode: Hex = LAUNCHPAD_TOKEN_CREATION_CODE,
): Hex {
  const key = cacheKey(factory, name, symbol, creationCode);
  const hit = initCodeHashCache.get(key);
  if (hit) return hit;
  const hash = computeLaunchTokenInitCodeHash(name, symbol, factory, creationCode);
  initCodeHashCache.set(key, hash);
  return hash;
}

/** Test helper: drop cached init code hashes. */
export function clearLaunchInitCodeHashCache(): void {
  initCodeHashCache.clear();
}

/** True when the EIP-55 address ends with exactly `0C0C`. */
export function hasOkAddressEnding(address: string): boolean {
  try {
    return getAddress(address).endsWith(OK_ADDRESS_SUFFIX);
  } catch {
    return false;
  }
}

/** Token-page notice. Hidden unless the 0C0C feature flag is on. */
export function shouldShowOkAddressSign(address: string, enabled: boolean): boolean {
  return enabled && hasOkAddressEnding(address);
}

/**
 * Pure CREATE2 prediction matching DirectLaunchFactory.predictToken, given the
 * already-read nonce, deployer and init code hash.
 */
export function predictTokenFromInputs(
  creator: Address,
  salt: Hex,
  inputs: PredictInputs,
): Address {
  const deploySalt = computeDirectLaunchDeploySalt(creator, salt, inputs.nonce);
  return computeCreate2Address(inputs.deployer, deploySalt, inputs.initCodeHash);
}

export function readerFromClient(client: PublicClient, factory: Address = LAUNCHPAD_ADDRESS as Address): PredictReader {
  return {
    creatorNonce: (creator) =>
      client.readContract({
        address: factory,
        abi: PREDICT_ABI,
        functionName: "creatorNonce",
        args: [creator],
      }) as Promise<bigint>,
    tokenDeployer: async () => {
      try {
        return (await client.readContract({
          address: factory,
          abi: PREDICT_ABI,
          functionName: "tokenDeployer",
        })) as Address;
      } catch {
        return LAUNCHPAD_TOKEN_DEPLOYER_ADDRESS as Address;
      }
    },
  };
}

/** Reads nonce and deployer, uses the cached init code hash, then predicts. */
export async function predictTokenOffchain(
  reader: PredictReader,
  creator: Address,
  name: string,
  symbol: string,
  salt: Hex,
  factory: Address = LAUNCHPAD_ADDRESS as Address,
  creationCode: Hex = LAUNCHPAD_TOKEN_CREATION_CODE,
): Promise<{ address: Address; inputs: PredictInputs }> {
  const [nonce, deployer] = await Promise.all([reader.creatorNonce(creator), reader.tokenDeployer()]);
  const initCodeHash = cachedLaunchInitCodeHash(name, symbol, factory, creationCode);
  const inputs = { nonce, deployer: getAddress(deployer), initCodeHash };
  return { address: predictTokenFromInputs(creator, salt, inputs), inputs };
}

/** On-chain predictToken eth_call, used just before a launch is sent. */
export async function predictTokenOnchain(
  client: PublicClient,
  creator: Address,
  name: string,
  symbol: string,
  salt: Hex,
  factory: Address = LAUNCHPAD_ADDRESS as Address,
): Promise<Address> {
  const predicted = (await client.readContract({
    address: factory,
    abi: PREDICT_ABI,
    functionName: "predictToken",
    args: [creator, name, symbol, salt],
  })) as Address;
  return getAddress(predicted);
}

export { PREDICT_ABI };
