/**
 * Protocol suites for the SDK: every OKPad contract set the SDK supports.
 *
 * New launches always go to the current suite (addresses.ts, which the V1.6 migration updates).
 * Tokens launched on an earlier suite stay on that suite's contracts forever, so reads, fee
 * collection, trades and claims for them must use that suite's addresses. A token is tied to its
 * suite by the factory that launched it.
 *
 * The V1.5 addresses below are a historical record, the same record web/lib/suites.ts keeps.
 * scripts/v16-migrate/migrate-v16.mjs skips this file, and scripts/check-manifests.mjs checks the
 * record against deployments/xlayer-196.json (the current contracts before the switch, and
 * previousV1_5, written by the migration script, after it).
 */
import type { PublicClient } from "viem";
import { XLAYER_MAINNET_ADDRESSES, type Address } from "./addresses.js";
import { directLaunchFactoryAbi } from "./abis.js";

export interface ProtocolSuite {
  /** Short name used in messages, e.g. "current" or "V1.5". */
  readonly label: string;
  readonly legacy: boolean;
  readonly factory: Address;
  readonly feeRouter: Address;
  readonly lpLocker: Address;
  readonly taxRouter: Address;
  readonly dividendFactory: Address;
  readonly deployBlock: bigint;
}

/** The V1.5 deployment on X Layer Mainnet (block 79,809,137). */
export const V1_5_SUITE: ProtocolSuite = {
  label: "V1.5",
  legacy: true,
  factory: "0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529",
  feeRouter: "0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a",
  lpLocker: "0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060",
  taxRouter: "0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621",
  dividendFactory: "0x874383527c3d2a4284F0CeC661631B8ef2452661",
  deployBlock: 79_809_137n,
};

function sameAddress(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The suite new launches use. */
export function currentSuite(): ProtocolSuite {
  return {
    label: "current",
    legacy: false,
    factory: XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory,
    feeRouter: XLAYER_MAINNET_ADDRESSES.FeeRouter,
    lpLocker: XLAYER_MAINNET_ADDRESSES.LpLocker,
    taxRouter: XLAYER_MAINNET_ADDRESSES.TaxRouter,
    dividendFactory: XLAYER_MAINNET_ADDRESSES.HolderDividendFactory,
    deployBlock: XLAYER_MAINNET_ADDRESSES.deployBlock,
  };
}

/** Earlier suites that are not the current one, so no suite is read twice. */
export function legacySuites(): ProtocolSuite[] {
  const current = currentSuite();
  return [V1_5_SUITE].filter((suite) => !sameAddress(suite.factory, current.factory));
}

/** Current suite first, then earlier ones. */
export function allSuites(): ProtocolSuite[] {
  return [currentSuite(), ...legacySuites()];
}

/** Suite whose factory is `factory`, or null when no known suite has it. */
export function findSuiteByFactory(factory: string | null | undefined): ProtocolSuite | null {
  if (!factory) return null;
  return allSuites().find((suite) => sameAddress(suite.factory, factory)) ?? null;
}

/**
 * Suite that launched `token`: the first known factory whose isLaunchToken(token) is true.
 * Null when no known factory launched it. Throws when a factory could not be read, so an RPC
 * failure is never mistaken for "not an OKPad token".
 */
export async function findTokenSuite(
  token: Address,
  client: Pick<PublicClient, "readContract">,
): Promise<ProtocolSuite | null> {
  const suites = allSuites();
  const answers = await Promise.all(
    suites.map((suite) =>
      client.readContract({
        address: suite.factory,
        abi: directLaunchFactoryAbi,
        functionName: "isLaunchToken",
        args: [token],
      }) as Promise<boolean>,
    ),
  );
  const index = answers.findIndex((answer) => answer === true);
  return index < 0 ? null : suites[index]!;
}

/**
 * Suite to use for reads and calls about `token`. A token no known factory launched resolves to the
 * current suite, which keeps the behaviour for addresses that are not OKPad tokens unchanged.
 */
export async function suiteForToken(
  token: Address,
  client: Pick<PublicClient, "readContract">,
): Promise<ProtocolSuite> {
  return (await findTokenSuite(token, client)) ?? currentSuite();
}

/** Earliest deployment block across all known suites, for scanners that must see earlier launches. */
export function earliestSuiteDeployBlock(): bigint {
  return allSuites().reduce((min, suite) => (suite.deployBlock < min ? suite.deployBlock : min), currentSuite().deployBlock);
}
