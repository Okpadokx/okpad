/**
 * Earlier OKPad contract sets the indexer keeps reading after the current set changes.
 *
 * Tokens launched on an earlier suite keep emitting events from that suite's contracts, so the
 * scanner watches those addresses too and starts no later than the earliest suite deployment.
 * The V1.5 addresses are a historical record, the same record web/lib/suites.ts keeps.
 * scripts/v16-migrate/migrate-v16.mjs skips this file, and scripts/check-manifests.mjs checks it
 * against deployments/xlayer-196.json (previousV1_5 after the V1.6 switch).
 */
import { CONTRACTS, START_BLOCK, type ContractName } from "./config.js";

export interface LegacySuite {
  readonly label: string;
  readonly deployBlock: bigint;
  readonly contracts: Readonly<Record<ContractName, string>>;
}

/** The V1.5 deployment on X Layer Mainnet (block 79,809,137). */
export const V1_5_INDEXER_SUITE: LegacySuite = {
  label: "V1.5",
  deployBlock: 79_809_137n,
  contracts: {
    DirectLaunchFactory: "0xcf454931d8f6bf6cc13dbfff85ff1fc320319529",
    FeeRouter: "0x029e47a8358a689a7935a9c4ad0ecf54a5b0076a",
    LpLocker: "0x07fb4ce7d8c3cc34c3b048d4122e86a173f8d060",
    TaxRouter: "0xa4e37db99444dda262e6f3ceb5a075b3ac1bd621",
    HolderDividendFactory: "0x874383527c3d2a4284f0cec661631b8ef2452661",
  },
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Earlier suites whose factory is not the current factory. */
export function legacyIndexerSuites(
  currentFactory: string = CONTRACTS.DirectLaunchFactory,
  known: readonly LegacySuite[] = [V1_5_INDEXER_SUITE],
): LegacySuite[] {
  return known.filter((suite) => !same(suite.contracts.DirectLaunchFactory, currentFactory));
}

/** Every address the scanner watches: the current contracts plus earlier suites. */
export function indexedAddresses(
  current: Readonly<Record<ContractName, string>> = CONTRACTS,
  legacy: readonly LegacySuite[] = legacyIndexerSuites(current.DirectLaunchFactory),
): string[] {
  const out: string[] = [];
  for (const address of [...Object.values(current), ...legacy.flatMap((suite) => Object.values(suite.contracts))]) {
    const lower = address.toLowerCase();
    if (!out.includes(lower)) out.push(lower);
  }
  return out;
}

/** Address to contract name, covering the current contracts and earlier suites. */
export function contractByAddress(
  current: Readonly<Record<ContractName, string>> = CONTRACTS,
  legacy: readonly LegacySuite[] = legacyIndexerSuites(current.DirectLaunchFactory),
): ReadonlyMap<string, ContractName> {
  const map = new Map<string, ContractName>();
  for (const suite of legacy) {
    for (const [name, address] of Object.entries(suite.contracts) as [ContractName, string][]) {
      map.set(address.toLowerCase(), name);
    }
  }
  // Current contracts win if an address were ever reused.
  for (const [name, address] of Object.entries(current) as [ContractName, string][]) {
    map.set(address.toLowerCase(), name);
  }
  return map;
}

/** Start block that still covers earlier suites, unless the operator set INDEXER_START_BLOCK. */
export function effectiveStartBlock(
  configured: bigint = START_BLOCK,
  legacy: readonly LegacySuite[] = legacyIndexerSuites(),
): bigint {
  return legacy.reduce((min, suite) => (suite.deployBlock < min ? suite.deployBlock : min), configured);
}
