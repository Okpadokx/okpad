"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { isAddress } from "viem";
import { useWalletSession } from "@/components/WalletSession";
import { pillAddr } from "@/lib/format";
import { readLaunchpadState, type TokenRow } from "@/lib/rpc";
import { fetchLaunchSnapshot, searchAllTokens, type SearchHit } from "@/lib/snapshotClient";
import { isHiddenFromPublicLists } from "@/lib/config";
import { OPEN_JUMP_SEARCH_EVENT } from "@/components/SearchShortcut";
import { useLocale } from "@/components/LocaleProvider";
import { T } from "@/components/T";
import { en } from "@/messages/en";

export function CommandJump({ trigger = true }: { trigger?: boolean } = {}) {
  const { tx } = useLocale();
  const router = useRouter();
  const wallet = useWalletSession();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  // Set when there are more launches than the list holds. Search then also asks the server.
  const [partial, setPartial] = useState(false);
  const [found, setFound] = useState<SearchHit[]>([]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
      if (event.key === "Escape") setOpen(false);
    };
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ handled: boolean }>).detail;
      if (detail) detail.handled = true;
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_JUMP_SEARCH_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_JUMP_SEARCH_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    fetchLaunchSnapshot(wallet.chainKey)
      .catch(() => readLaunchpadState(wallet.chainKey))
      .then((state) => {
        setTokens(state.tokens);
        setPartial("tokenCount" in state && state.tokenCount !== null);
      })
      .catch(() => setTokens([]));
  }, [open, wallet.chainKey]);

  useEffect(() => {
    const text = query.trim();
    setFound([]);
    if (!partial || text.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchAllTokens(text)
        .then((rows) => {
          if (!cancelled) setFound(rows);
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, partial]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rows: { href: string; label: string; detail: string }[] = [];
    if (needle && isAddress(needle)) {
      // Internal pre-launch verification tokens have no public token page, so an exact address paste does not offer one.
      const match = tokens.find((item) => item.address.toLowerCase() === needle);
      const token = isHiddenFromPublicLists(needle) || (match && isHiddenFromPublicLists(match)) ? undefined : match;
      if (token) rows.push({ href: `/token/${token.address}`, label: `${token.name} (${token.symbol})`, detail: en.CommandJump.tokenPage });
      rows.push({ href: `/profile/${needle}`, label: pillAddr(needle), detail: en.LaunchApp.profile });
    }
    for (const token of tokens) {
      // Internal pre-launch verification tokens never appear in search results.
      if (isHiddenFromPublicLists(token)) continue;
      if (!needle || token.name.toLowerCase().includes(needle) || token.symbol.toLowerCase().includes(needle) || token.address.toLowerCase().includes(needle)) {
        rows.push({ href: `/token/${token.address}`, label: `${token.name} (${token.symbol})`, detail: pillAddr(token.address) });
      }
    }
    for (const token of found) {
      if (isHiddenFromPublicLists(token)) continue;
      rows.push({ href: `/token/${token.address}`, label: `${token.name} (${token.symbol})`, detail: pillAddr(token.address) });
    }
    const seen = new Set<string>();
    return rows
      .filter((row) => {
        if (seen.has(row.href + row.label)) return false;
        seen.add(row.href + row.label);
        return true;
      })
      .slice(0, 8);
  }, [query, tokens, found]);

  const { href: localize } = useLocale();

  function go(href: string) {
    setOpen(false);
    setQuery("");
    router.push(localize(href));
  }

  return (
    <>
      {trigger ? (
      <button
        type="button"
        aria-label={tx(en.CommandJump.search2)}
        className="rounded border border-line px-2 py-1.5 text-xs text-mute sm:text-sm"
        onClick={() => setOpen(true)}
      >
        <span className="sm:hidden" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <circle cx="6" cy="6" r="4.2" stroke="currentColor" strokeWidth="1.4" />
            <path d="M9.2 9.2 12.2 12.2" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </span>
        <span className="hidden items-center gap-1.5 sm:inline-flex"><T k="CommandJump.search" parts={{ t0: <kbd className="rounded border border-line px-1 font-mono text-[10px] leading-4 text-mute" aria-hidden="true">/</kbd> }} /></span>
      </button>
      ) : null}
      {open ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-3 pt-16" role="dialog" aria-label={tx(en.CommandJump.jumpSearch)}>
          <div className="w-full max-w-lg rounded border border-line bg-card p-3">
            <input
              autoFocus
              className="w-full rounded border border-line px-3 py-2 text-sm"
              placeholder={tx(en.CommandJump.searchTokenTickerOr0x)}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && results[0]) go(results[0].href);
              }}
            />
            <ul className="mt-2 grid gap-1">
              {results.length === 0 ? (
                <li className="px-2 py-3 text-sm text-mute"><T k="CommandJump.noMatchingTokenOrAddress" /></li>
              ) : (
                results.map((row) => (
                  <li key={`${row.href}-${row.label}`}>
                    <button className="flex w-full items-center justify-between rounded px-2 py-2 text-left text-sm hover:bg-raised" onClick={() => go(row.href)}>
                      <span>{row.label}</span>
                      <span className="text-xs text-mute">{tx(row.detail)}</span>
                    </button>
                  </li>
                ))
              )}
            </ul>
            <button className="mt-2 text-xs text-mute" onClick={() => setOpen(false)}><T k="CommandJump.close" /></button>
          </div>
        </div>
      ) : null}
    </>
  );
}
