/**
 * Thin read helpers over the RPC client using viem for ABI encoding/decoding.
 */
import { decodeFunctionResult, encodeFunctionData, type Abi, type Address, type Hex } from "viem";
import type { RpcClient } from "./rpc.js";

export async function readContract<T = unknown>(
  rpc: RpcClient,
  address: Address,
  abi: Abi,
  functionName: string,
  args: readonly unknown[] = [],
  block: bigint | "latest" = "latest",
): Promise<T> {
  const data = encodeFunctionData({ abi, functionName, args } as never);
  const result = await rpc.call({ to: address, data }, block);
  return decodeFunctionResult({ abi, functionName, data: result as Hex } as never) as T;
}

export function encodeCall(abi: Abi, functionName: string, args: readonly unknown[] = []): Hex {
  return encodeFunctionData({ abi, functionName, args } as never);
}
