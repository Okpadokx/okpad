"use client";

import { useState } from "react";
import { formatUsdPrice } from "@/lib/format";
import { pairCode, pairGroups, pairName } from "@/lib/pairs";
import { FIXED_QUOTE_ASSETS, QUOTE_ASSETS, type QuoteAsset } from "@/lib/quotes";
import { QuoteLogo } from "@/components/QuoteLogo";
import { ChoiceGroup, inputClass, linkButton, tileClass } from "./fields";

const COMMON = ["OKB", "USDT0", "xBTC", "xETH"];

function PairOption({ asset, selected, usd, onSelect }: { asset: QuoteAsset; selected: boolean; usd: number; onSelect: () => void }) {
  return (
    <label className={tileClass(selected) + " flex min-w-0 items-start justify-between gap-2 px-3 py-2.5"}>
      <input type="radio" name="launch-pair" value={asset.id} checked={selected} onChange={onSelect} className="sr-only" />
      <QuoteLogo symbol={asset.symbol} size={20} className="mt-0.5" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-ink">{pairCode(asset)}</span>
        <span className="block truncate text-xs text-mute">{pairName(asset)}</span>
      </span>
      {usd > 0 ? <span className="tabular shrink-0 text-xs text-mute">{(asset.kind === "coin" ? "~" : "") + formatUsdPrice(usd)}</span> : null}
    </label>
  );
}

/** Four common pairs up front, and every pair behind a search. */
export function PairPicker({
  value,
  usdPrices,
  pairCoins,
  onChange,
}: {
  value: string;
  usdPrices: Record<string, number>;
  /** OKPad coins that can be picked right now. */
  pairCoins: ReadonlySet<string>;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const groups = pairGroups(query, pairCoins);
  const found = groups.reduce((sum, group) => sum + group.items.length, 0);
  // A chosen pair that isn't one of the common four takes the last place, so the choice stays visible.
  const ids = COMMON.includes(value) ? COMMON : [...COMMON.slice(0, 3), value];
  const option = (asset: QuoteAsset) => (
    <PairOption key={asset.id} asset={asset} selected={asset.id === value} usd={usdPrices[asset.id] ?? 0} onSelect={() => onChange(asset.id)} />
  );

  return (
    <ChoiceGroup legend="Pair">
      {open ? (
        <div className="rounded-lg border border-white/[0.12]">
          <div className="border-b border-white/[0.08] p-2">
            <input
              type="search"
              aria-label="Search pairs"
              placeholder="Search, for example Nvidia or USDC"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
              className={inputClass(false)}
            />
            <p role="status" className="sr-only">
              {query ? found + (found === 1 ? " pair found" : " pairs found") : ""}
            </p>
          </div>
          <div className="max-h-80 overflow-y-auto overscroll-contain p-2">
            {groups.map((group) => (
              <div key={group.id} role="group" aria-label={group.label} className="mb-3 last:mb-0">
                <div className="mb-1.5 px-1 text-xs text-mute">{group.label}</div>
                <div className="grid gap-1.5 sm:grid-cols-2">{group.items.map(option)}</div>
              </div>
            ))}
            {found === 0 ? <p className="px-1 py-6 text-center text-sm text-mute">No pair matches that. Try a ticker like NVDA.</p> : null}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">{ids.map((id) => QUOTE_ASSETS.find((item) => item.id === id)).map((asset) => (asset ? option(asset) : null))}</div>
      )}
      <button
        type="button"
        aria-expanded={open}
        className={linkButton + " mt-2.5"}
        onClick={() => {
          setOpen(!open);
          setQuery("");
        }}
      >
        {open ? "Show fewer pairs" : "Search all " + (FIXED_QUOTE_ASSETS.length + pairCoins.size) + (pairCoins.size > 0 ? " pairs, including stocks and OKPad coins" : " pairs, including stocks")}
      </button>
    </ChoiceGroup>
  );
}
