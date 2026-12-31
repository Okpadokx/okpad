/**
 * Protocol suites: every OKPad contract set the site supports.
 *
 * New tokens always launch on the current suite (lib/config.ts and env vars). Tokens launched on an
 * earlier suite stay on that suite's contracts forever, so reads, trades, fee collection and claims
 * for them must use that suite's addresses. A token is tied to its suite by the factory that launched
 * it, which stays correct when the site switches its current suite.
 *
 * The legacy addresses below are historical records. scripts/v16-migrate/migrate-v16.mjs skips this
 * file and scripts/check-manifests.mjs verifies them against deployments/xlayer-196.json.
 */
import type { Address } from "viem";
import {
  DEPLOY_BLOCK,
  FEE_ROUTER_ADDRESS,
  HOLDER_DIVIDEND_FACTORY_ADDRESS,
  LAUNCHPAD_ADDRESS,
  LP_LOCKER_ADDRESS,
  TAX_ROUTER_ADDRESS,
} from "./config.ts";

export type ProtocolSuite = {
  /** Short name used in messages, e.g. "current" or "V1.5". */
  label: string;
  legacy: boolean;
  factory: Address;
  feeRouter: Address;
  lpLocker: Address;
  taxRouter: Address;
  dividendFactory: Address;
  deployBlock: bigint;
};

export const V1_5_SUITE: ProtocolSuite = {
  label: "V1.5",
  legacy: true,
  factory: "0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529",
  feeRouter: "0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a",
  lpLocker: "0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060",
  taxRouter: "0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621",
  dividendFactory: "0x874383527c3d2a4284F0CeC661631B8ef2452661",
  deployBlock: 79809137n,
};

function sameAddress(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Legacy suites that are not the current one, so a suite is never read twice. */
export function legacySuitesFor(current: Pick<ProtocolSuite, "factory">, known: readonly ProtocolSuite[]): ProtocolSuite[] {
  return known.filter((suite) => !sameAddress(suite.factory, current.factory));
}

export const CURRENT_SUITE: ProtocolSuite = {
  label: "current",
  legacy: false,
  factory: LAUNCHPAD_ADDRESS,
  feeRouter: FEE_ROUTER_ADDRESS,
  lpLocker: LP_LOCKER_ADDRESS,
  taxRouter: TAX_ROUTER_ADDRESS,
  dividendFactory: HOLDER_DIVIDEND_FACTORY_ADDRESS as Address,
  deployBlock: DEPLOY_BLOCK,
};

export const LEGACY_SUITES: readonly ProtocolSuite[] = legacySuitesFor(CURRENT_SUITE, [V1_5_SUITE]);

/** Current suite first, then earlier ones. */
export const ALL_SUITES: readonly ProtocolSuite[] = [CURRENT_SUITE, ...LEGACY_SUITES];

/** OKPad coins as pairs need the V1.6 contracts, which keep a pair coin's own fees apart. V1.5 never takes them. */
export function takesPairCoins(suite: Pick<ProtocolSuite, "factory">): boolean {
  return !sameAddress(suite.factory, V1_5_SUITE.factory);
}

export const UNKNOWN_SUITE_MESSAGE =
  "This token uses OKPad contracts this page doesn't know yet. Reload the page and try again.";

/**
 * Suite for a launch factory. Rows without a factory come from snapshots made before tokens carried
 * one, when only the current suite was listed. Null when the factory is not a known suite.
 */
export function findSuite(factory: string | null | undefined): ProtocolSuite | null {
  if (!factory) return CURRENT_SUITE;
  return ALL_SUITES.find((suite) => sameAddress(suite.factory, factory)) ?? null;
}

/** Suite a transaction for this token must use. Throws rather than guess when the factory is unknown. */
export function suiteForToken(token: { factory?: string | null }): ProtocolSuite {
  const suite = findSuite(token.factory);
  if (!suite) throw new Error(UNKNOWN_SUITE_MESSAGE);
  return suite;
}

/** "current contracts" or "V1.5 contracts", for messages. */
export function suiteContractsLabel(suite: Pick<ProtocolSuite, "label">): string {
  return `${suite.label} contracts`;
}
