"use client";

import { useState } from "react";
import { formatUsdPrice } from "@/lib/format";
import { pairCode, pairGroups, pairName } from "@/lib/pairs";
import { QUOTE_ASSETS, type QuoteAsset } from "@/lib/quotes";
import { ChoiceGroup, inputClass, linkButton, tileClass } from "./fields";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const COMMON = [en.HolderDividendsPanel.okb, en.launch_PairPicker.usdt0, "xBTC", "xETH"];

function PairOption({ asset, selected, usd, onSelect }: { asset: QuoteAsset; selected: boolean; usd: number; onSelect: () => void }) {
  return (
    <label className={tileClass(selected) + " flex min-w-0 items-baseline justify-between gap-2 px-3 py-2.5"}>
      <input type="radio" name="launch-pair" value={asset.id} checked={selected} onChange={onSelect} className="sr-only" />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink">{pairCode(asset)}</span>
        <span className="block truncate text-xs text-mute">{pairName(asset)}</span>
      </span>
      {usd > 0 ? <span className="tabular shrink-0 text-xs text-mute">{formatUsdPrice(usd)}</span> : null}
    </label>
  );
}

/** Four common pairs up front, and every pair behind a search. */
export function PairPicker({ value, usdPrices, onChange }: { value: string; usdPrices: Record<string, number>; onChange: (id: string) => void }) {
  const { tx } = useLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const groups = pairGroups(query);
  const found = groups.reduce((sum, group) => sum + group.items.length, 0);
  // A chosen pair that isn't one of the common four takes the last place, so the choice stays visible.
  const ids = COMMON.includes(value) ? COMMON : [...COMMON.slice(0, 3), value];
  const option = (asset: QuoteAsset) => (
    <PairOption key={asset.id} asset={asset} selected={asset.id === value} usd={usdPrices[asset.id] ?? 0} onSelect={() => onChange(asset.id)} />
  );

  return (
    <ChoiceGroup legend={tx(en.launch_PairPicker.pair)} hint={tx(en.launch_PairPicker.whatPeoplePayWithTo)}>
      {open ? (
        <div className="rounded-lg border border-white/[0.12]">
          <div className="border-b border-white/[0.08] p-2">
            <input
              type="search"
              aria-label={tx(en.launch_PairPicker.searchPairs)}
              placeholder={tx(en.launch_PairPicker.searchForExampleNvidiaOr)}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
              className={inputClass(false)}
            />
            <p role="status" className="sr-only">
              {query ? found + (found === 1 ? tx(en.launch_PairPicker.pairFound) : tx(en.launch_PairPicker.pairsFound)) : ""}
            </p>
          </div>
          <div className="max-h-80 overflow-y-auto overscroll-contain p-2">
            {groups.map((group) => (
              <div key={group.id} role="group" aria-label={tx(group.label)} className="mb-3 last:mb-0">
                <div className="mb-1.5 px-1 text-xs text-mute">{tx(group.label)}</div>
                <div className="grid gap-1.5 sm:grid-cols-2">{group.items.map(option)}</div>
              </div>
            ))}
            {found === 0 ? <p className="px-1 py-6 text-center text-sm text-mute"><T k="launch_PairPicker.noPairMatchesThatTry" /></p> : null}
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
        {open ? tx(en.launch_PairPicker.showFewerPairs) : tx("Search all " + QUOTE_ASSETS.length + " pairs, including stocks")}
      </button>
    </ChoiceGroup>
  );
}
