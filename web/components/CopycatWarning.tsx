"use client";

import { useEffect, useMemo, useState } from "react";
import {
  HIDDEN_TEST_TOKEN_LABELS,
  OKPAD_BRAND,
  WELL_KNOWN_COINS,
  describeCopycatMatch,
  findCopycatMatches,
  quoteAssetTargets,
  withLaunchOrder,
  type CopycatMatch,
  type CopycatTarget,
} from "@/lib/copycat";
import { parseMetadata } from "@/lib/metadata";
import { QUOTE_ASSETS } from "@/lib/quotes";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

type ListedToken = {
  address: string;
  name: string;
  symbol: string;
  metadataURI?: string;
  imageHash?: string;
  launchIndex?: number;
  createdAt?: string;
  factory?: string;
};

const BASE_TARGETS: CopycatTarget[] = [
  ...HIDDEN_TEST_TOKEN_LABELS,
  ...quoteAssetTargets(QUOTE_ASSETS),
  ...WELL_KNOWN_COINS,
  ...OKPAD_BRAND,
];

type Candidate = { name: string; symbol: string; image?: string; address?: string };

const answers = new Map<string, CopycatTarget[]>();

/** The site compares against every launch and sends only the ones that could match. */
async function loadTokenTargets(query: string): Promise<CopycatTarget[]> {
  const known = answers.get(query);
  if (known) return known;
  const res = await fetch("/api/token-directory?" + query, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error("directory unavailable");
  const data = (await res.json()) as { tokens?: ListedToken[] };
  const targets = (data.tokens ?? []).map((t) => ({
    kind: "okpad-token" as const,
    name: t.name,
    symbol: t.symbol,
    address: t.address,
    image: parseMetadata(t.metadataURI).image,
    imageHash: t.imageHash,
    launchIndex: typeof t.launchIndex === "number" ? t.launchIndex : undefined,
    createdAt: typeof t.createdAt === "string" ? t.createdAt : undefined,
    factory: typeof t.factory === "string" ? t.factory : undefined,
  }));
  if (answers.size >= 50) answers.clear();
  answers.set(query, targets);
  return targets;
}

function targetQuery({ name, symbol, image, address }: Candidate, imageHash?: string): string {
  if (address) return new URLSearchParams({ address: address.toLowerCase() }).toString();
  if (!name.trim() && !symbol.trim() && !image?.trim()) return "";
  return new URLSearchParams({ name: name.trim(), symbol: symbol.trim(), image: image?.trim() ?? "", imageHash: imageHash ?? "" }).toString();
}

const clientImageHashCache = new Map<string, string | null>();

function useImageContentHash(image?: string): string | undefined {
  const [hash, setHash] = useState<string | undefined>(undefined);
  const trimmed = image?.trim() ?? "";

  useEffect(() => {
    if (!trimmed || (!/^https:\/\//i.test(trimmed) && !/^ipfs:\/\//i.test(trimmed) && !/^ar:\/\//i.test(trimmed))) {
      setHash(undefined);
      return;
    }
    if (clientImageHashCache.has(trimmed)) {
      setHash(clientImageHashCache.get(trimmed) ?? undefined);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch("/api/image-hash?url=" + encodeURIComponent(trimmed))
        .then((r) => (r.ok ? (r.json() as Promise<{ hash?: string | null }>) : { hash: null }))
        .then((data) => {
          const h = data?.hash ?? null;
          clientImageHashCache.set(trimmed, h);
          if (!cancelled) setHash(h ?? undefined);
        })
        .catch(() => {
          if (!cancelled) setHash(undefined);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmed]);

  return hash;
}

function useCopycatMatches(candidate: Candidate): CopycatMatch[] {
  const [tokenTargets, setTokenTargets] = useState<CopycatTarget[]>([]);
  const { name, symbol, image, address } = candidate;
  const imageHash = useImageContentHash(image);
  const query = targetQuery(candidate, imageHash);
  useEffect(() => {
    if (!query) return setTokenTargets([]);
    let cancelled = false;
    // Wait for a pause in typing on the launch form.
    const timer = setTimeout(
      () => {
        loadTokenTargets(query)
          .then((rows) => {
            if (!cancelled) setTokenTargets(rows);
          })
          .catch(() => undefined);
      },
      address ? 0 : 400,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, address]);
  return useMemo(
    () =>
      findCopycatMatches({ name, symbol, image, imageHash, address }, [
        ...tokenTargets,
        ...withLaunchOrder(BASE_TARGETS, tokenTargets),
      ]),
    [name, symbol, image, imageHash, address, tokenTargets],
  );
}

function MatchList({ matches, heading }: { matches: CopycatMatch[]; heading: string }) {
  if (matches.length === 0) return null;
  const lines = [...new Set(matches.map(describeCopycatMatch))].slice(0, 4);
  return (
    <div
      role="status"
      data-testid="copycat-warning"
      className="rounded-lg border border-amber-400/40 bg-amber-400/[0.06] px-3 py-2 text-sm text-ink"
    >
      <p className="font-medium text-amber-200">{heading}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-mute">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

/** Launch form warning: shown while typing when the name, ticker or artwork copies something known. */
export function LaunchCopycatWarning({ name, symbol, image }: { name: string; symbol: string; image: string }) {
  const { tx } = useLocale();
  const matches = useCopycatMatches({ name, symbol, image });
  return <MatchList matches={matches} heading={tx(en.CopycatWarning.thisLooksLikeACopy)} />;
}

/** Token page warning: shown when a launched token copies another OKPad token, a quote asset or a well-known coin. */
export function TokenCopycatWarning({
  address,
  name,
  symbol,
  image,
}: {
  address: string;
  name: string;
  symbol: string;
  image?: string;
}) {
  const { tx } = useLocale();
  const matches = useCopycatMatches({ name, symbol, image, address });
  return <MatchList matches={matches} heading={tx(en.CopycatWarning.possibleCopycatToken)} />;
}
