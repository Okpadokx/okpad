"use client";

import { useEffect, useState } from "react";
import { visibleExploreTokens } from "@/lib/config";
import { MIN_QUERY, searchText } from "@/lib/publicList";
import type { TokenRow } from "@/lib/rpc";
import { searchTokenList } from "@/lib/snapshotClient";

const TYPING_MS = 300;

export type TokenSearch = {
  /** Matches among all tokens. Until the first answer, and for a complete list, empty. */
  rows: TokenRow[];
  /** What to tell the person about the search, or null when the list on the page is all there is. */
  note: string | null;
  loading: boolean;
  failed: boolean;
  retry: () => void;
};

const NONE: TokenRow[] = [];

/** Searches every launch when the page holds only some of them. With a complete list nothing is asked. */
export function useTokenSearch(query: string, tokenCount: number | null): TokenSearch {
  const text = searchText(query).replace(/^\$/, "").slice(0, 64);
  const [answer, setAnswer] = useState<{ text: string; rows: TokenRow[]; total: number; failed: boolean }>({ text: "", rows: NONE, total: 0, failed: false });
  const [attempt, setAttempt] = useState(0);
  const partial = tokenCount !== null;
  const active = partial && text.length >= MIN_QUERY;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchTokenList(text)
        .then(({ rows, total }) => {
          if (!cancelled) setAnswer({ text, rows: visibleExploreTokens(rows), total, failed: false });
        })
        .catch(() => {
          if (!cancelled) setAnswer((last) => ({ ...last, text, total: 0, failed: true }));
        });
    }, TYPING_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, text, attempt]);

  const retry = () => {
    setAnswer((last) => ({ ...last, text: "", failed: false }));
    setAttempt((n) => n + 1);
  };
  if (!active) return { rows: NONE, note: partial && text ? `Type one more character to search all ${tokenCount} tokens.` : null, loading: false, failed: false, retry };
  const loading = answer.text !== text;
  const failed = !loading && answer.failed;
  const note = loading
    ? `Searching all ${tokenCount} tokens…`
    : failed
      ? "Couldn't search every token just now, so older ones can be missing here."
      : answer.total > answer.rows.length
        ? `${answer.total} tokens match. The best ${answer.rows.length} are here, so type more of the name to narrow it down.`
        : null;
  // Earlier matches stay while the next answer loads. The list is filtered by the new text anyway.
  return { rows: answer.rows, note, loading, failed, retry };
}
