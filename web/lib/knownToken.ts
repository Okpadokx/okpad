import type { Address, PublicClient } from "viem";
import { launchpadAbi } from "./abi.ts";
import { withDeadline } from "./deadline.ts";

const CHECK_TIMEOUT_MS = 4_000;
const MAX_KNOWN = 5_000;
const known = new Set<string>();

/** True when the contract itself answered with a revert, rather than the network failing. */
function isContractRevert(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 8; depth += 1) {
    if ((current as { name?: string }).name === "ContractFunctionRevertedError") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Whether an OKPad factory launched this token. The factory reverts for a token it did not launch,
 * which is a clear "no". Returns null when the chain could not be read, so callers never treat an
 * outage as an answer.
 */
export async function isFactoryToken(
  client: Pick<PublicClient, "readContract">,
  token: Address,
  factories: readonly Address[],
): Promise<boolean | null> {
  const key = token.toLowerCase();
  if (known.has(key)) return true;
  const answers = await Promise.all(
    [...new Set(factories.map((f) => f.toLowerCase() as Address))].map(async (address) => {
      try {
        const info = await withDeadline(
          client.readContract({ address, abi: launchpadAbi, functionName: "getTokenInfo", args: [token] }),
          CHECK_TIMEOUT_MS,
          "Token check",
        );
        return info.createdAt > 0n;
      } catch (error) {
        return isContractRevert(error) ? false : null;
      }
    }),
  );
  if (answers.includes(true)) {
    if (known.size >= MAX_KNOWN) known.clear();
    known.add(key);
    return true;
  }
  return answers.length > 0 && answers.every((a) => a === false) ? false : null;
}
