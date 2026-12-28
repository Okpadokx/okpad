import { createPublicClient, http, type PublicClient } from "viem";
import {
  XLAYER_MAINNET_CHAIN_ID,
  XLAYER_MAINNET_FALLBACK_RPC_URL,
  XLAYER_MAINNET_RPC_URL,
  xlayerMainnet,
} from "@okpad/sdk";

/** Read-only ABI fragments for DirectLaunchFactory getters not exported by @okpad/sdk. */
export const factoryQuoteAbi = [
  {
    type: "function",
    name: "allowedQuotes",
    stateMutability: "view",
    inputs: [{ name: "index", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "quoteConfig",
    stateMutability: "view",
    inputs: [{ name: "quote", type: "address" }],
    outputs: [
      { name: "allowed", type: "bool" },
      { name: "decimals", type: "uint8" },
      { name: "preset0", type: "uint256" },
      { name: "preset1", type: "uint256" },
      { name: "preset2", type: "uint256" },
    ],
  },
] as const;

/** Read-only ABI fragment for Uniswap V3 NonfungiblePositionManager.ownerOf. */
export const positionManagerOwnerAbi = [
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
] as const;

export interface RpcSession {
  readonly client: PublicClient;
  readonly rpcUrl: string;
  readonly blockNumber: bigint;
}

export function rpcCandidates(explicit?: string): string[] {
  if (explicit) return [explicit];
  const env = process.env.OKPAD_RPC_URL;
  return [env, XLAYER_MAINNET_RPC_URL, XLAYER_MAINNET_FALLBACK_RPC_URL].filter(
    (u): u is string => typeof u === "string" && u.length > 0,
  );
}

/**
 * Connects to the first reachable X Layer RPC and refuses any endpoint whose
 * chain id is not 196. The CLI only ever uses a public (read-only) client.
 */
export async function connectReadOnly(explicit?: string): Promise<RpcSession> {
  let lastError: unknown;
  for (const rpcUrl of rpcCandidates(explicit)) {
    try {
      const client = createPublicClient({ chain: xlayerMainnet, transport: http(rpcUrl, { timeout: 20_000 }) });
      const chainId = await client.getChainId();
      if (chainId !== XLAYER_MAINNET_CHAIN_ID) {
        throw new Error(`RPC ${rpcUrl} returned chainId ${chainId}, expected ${XLAYER_MAINNET_CHAIN_ID}`);
      }
      const blockNumber = await client.getBlockNumber();
      return { client, rpcUrl, blockNumber };
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    `Could not reach an X Layer Mainnet (196) RPC: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}
