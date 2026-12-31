import type { Address } from "viem";
import { withDeadline } from "./deadline.ts";
import { isFactoryToken } from "./knownToken.ts";
import { getPublicClient } from "./rpc";
import { readCachedLaunchSnapshotFull } from "./snapshotCache";
import { ALL_SUITES } from "./suites.ts";

const SNAPSHOT_DEADLINE_MS = 2_500;

/** True or false when OKPad knows whether it launched this token; null when the chain could not be read. */
export async function isLaunchedToken(token: Address): Promise<boolean | null> {
  const listed = await withDeadline(readCachedLaunchSnapshotFull("mainnet"), SNAPSHOT_DEADLINE_MS).catch(() => null);
  if (listed?.tokens.some((t) => t.address.toLowerCase() === token.toLowerCase())) return true;
  return isFactoryToken(getPublicClient("mainnet"), token, ALL_SUITES.map((suite) => suite.factory));
}
