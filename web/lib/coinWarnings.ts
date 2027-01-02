/**
 * Plain-language coin warnings built only from facts that were actually read.
 * A missing read never becomes a warning.
 */

import {
  OKPAD_BRAND,
  WELL_KNOWN_COINS,
  describeCopycatMatch,
  findCopycatMatches,
  type CopycatTarget,
} from "./copycat.ts";

export const TAX_WARN_BPS = 500;
export const CREATOR_LARGE_SHARE_BPS = 500;
export const UNLOCK_SOON_SECONDS = 7 * 24 * 60 * 60;

export type CoinWarningKind =
  | "tax"
  | "max-wallet"
  | "max-tx"
  | "creator-share"
  | "liquidity"
  | "copycat";

export type CoinWarning = {
  kind: CoinWarningKind;
  text: string;
};

export type CoinFacts = {
  address: string;
  name?: string;
  symbol?: string;
  image?: string;
  imageHash?: string;
  /** Buy tax in basis points, only when a tax read succeeded. */
  buyTaxBps?: number;
  /** Sell tax in basis points, only when a tax read succeeded. */
  sellTaxBps?: number;
  totalSupply?: bigint;
  maxWallet?: bigint;
  maxTx?: bigint;
  creatorBalance?: bigint;
  /** True when a lock read showed the liquidity cannot be withdrawn. */
  liquidityLocked?: boolean;
  /** Unix seconds when locked liquidity can be withdrawn. */
  liquidityUnlockAt?: number;
  nowSeconds?: number;
  copycatTargets?: readonly CopycatTarget[];
};

export function launchedOnOkpad(address: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(address) && address.toLowerCase().endsWith("0c0c");
}

export function okpadLaunchNote(address: string): string | null {
  if (!launchedOnOkpad(address)) return null;
  return "This address ends in 0C0C, so it was launched on OKPad. That is not proof the coin is safe.";
}

/** Values at or under 100 are treated as a percent. Larger values up to 10000 are basis points. */
export function taxValueToBps(raw: bigint): number | null {
  if (raw < 0n) return null;
  if (raw <= 100n) return Number(raw) * 100;
  if (raw <= 10_000n) return Number(raw);
  return null;
}

function pct(bps: number): string {
  const value = bps / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function shareBps(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Number((part * 10_000n) / total);
}

export function buildCoinWarnings(facts: CoinFacts): CoinWarning[] {
  const warnings: CoinWarning[] = [];
  const buy = facts.buyTaxBps;
  const sell = facts.sellTaxBps;
  if ((buy !== undefined && buy > TAX_WARN_BPS) || (sell !== undefined && sell > TAX_WARN_BPS)) {
    const parts: string[] = [];
    if (buy !== undefined && buy > TAX_WARN_BPS) parts.push(`buy tax is ${pct(buy)}%`);
    if (sell !== undefined && sell > TAX_WARN_BPS) parts.push(`sell tax is ${pct(sell)}%`);
    warnings.push({ kind: "tax", text: `This coin charges more than 5%: ${parts.join(" and ")}.` });
  }

  const supply = facts.totalSupply;
  if (supply !== undefined && facts.maxWallet !== undefined && facts.maxWallet > 0n && facts.maxWallet < supply) {
    warnings.push({
      kind: "max-wallet",
      text: `One wallet can hold at most ${pct(shareBps(facts.maxWallet, supply))}% of the supply.`,
    });
  }
  if (supply !== undefined && facts.maxTx !== undefined && facts.maxTx > 0n && facts.maxTx < supply) {
    warnings.push({
      kind: "max-tx",
      text: `One trade can move at most ${pct(shareBps(facts.maxTx, supply))}% of the supply.`,
    });
  }

  if (supply !== undefined && facts.creatorBalance !== undefined && supply > 0n) {
    const held = shareBps(facts.creatorBalance, supply);
    if (held >= CREATOR_LARGE_SHARE_BPS) {
      warnings.push({
        kind: "creator-share",
        text: `The creator holds ${pct(held)}% of the supply.`,
      });
    }
  }

  const now = facts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (facts.liquidityLocked === false) {
    warnings.push({ kind: "liquidity", text: "The trading liquidity is not locked." });
  } else if (
    facts.liquidityLocked === true &&
    facts.liquidityUnlockAt !== undefined &&
    facts.liquidityUnlockAt > 0 &&
    facts.liquidityUnlockAt <= now + UNLOCK_SOON_SECONDS
  ) {
    const when = facts.liquidityUnlockAt <= now ? "now" : "within 7 days";
    warnings.push({
      kind: "liquidity",
      text: facts.liquidityUnlockAt <= now
        ? "The trading liquidity is not locked."
        : `The trading liquidity unlocks ${when}.`,
    });
  }

  if (facts.name || facts.symbol) {
    const targets = facts.copycatTargets ?? [...WELL_KNOWN_COINS, ...OKPAD_BRAND];
    const matches = findCopycatMatches(
      {
        name: facts.name ?? "",
        symbol: facts.symbol ?? "",
        image: facts.image,
        imageHash: facts.imageHash,
        address: facts.address,
      },
      targets,
    );
    for (const match of matches.slice(0, 3)) {
      warnings.push({ kind: "copycat", text: describeCopycatMatch(match) });
    }
  }

  return warnings;
}
