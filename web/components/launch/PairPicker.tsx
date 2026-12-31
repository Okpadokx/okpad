"use client";

import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

import { useState } from "react";
import { formatUsdPrice } from "@/lib/format";
import { APP_GITHUB_URL } from "@/lib/config";
import { pairAddressSearchEnabled, pairAddressSearchStatus, pairCode, pairGroups, pairName } from "@/lib/pairs";
import { FIXED_QUOTE_ASSETS, QUOTE_ASSETS, type QuoteAsset } from "@/lib/quotes";
import { ChoiceGroup, inputClass, linkButton, tileClass } from "./fields";

const COMMON = ["OKB", "USDT0", "xBTC", "xETH"];

function PairOption({ asset, selected, usd, onSelect }: { asset: QuoteAsset; selected: boolean; usd: number; onSelect: () => void }) {
  return (
    <label className={tileClass(selected) + " flex min-w-0 items-baseline justify-between gap-2 px-3 py-2.5"}>
      <input type="radio" name="launch-pair" value={asset.id} checked={selected} onChange={onSelect} className="sr-only" />
      <span className="min-w-0">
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
  const { t, tx } = useLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const addressSearchEnabled = pairAddressSearchEnabled(process.env.NEXT_PUBLIC_OKPAD_PAIR_ADDRESS_ENABLED);
  const groups = pairGroups(query, pairCoins, addressSearchEnabled);
  const found = groups.reduce((sum, group) => sum + group.items.length, 0);
  const addressStatus = addressSearchEnabled ? pairAddressSearchStatus(query, groups.flatMap((group) => group.items)) : null;
  // A chosen pair that isn't one of the common four takes the last place, so the choice stays visible.
  const ids = COMMON.includes(value) ? COMMON : [...COMMON.slice(0, 3), value];
  const option = (asset: QuoteAsset) => (
    <PairOption key={asset.id} asset={asset} selected={asset.id === value} usd={usdPrices[asset.id] ?? 0} onSelect={() => onChange(asset.id)} />
  );

  return (
    <ChoiceGroup legend="Pair" hint="What people pay with to buy your token, and what your fees are paid in.">
      {open ? (
        <div className="rounded-lg border border-white/[0.12]">
          <div className="border-b border-white/[0.08] p-2">
            <input
              type="search"
              aria-label={tx("Search pairs")}
              placeholder={tx(addressSearchEnabled ? "Search name, ticker or paste an address" : "Search, for example Nvidia or USDC")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
              className={inputClass(false)}
            />
            <p role="status" className="sr-only">
              {query ? found + t(found === 1 ? "launch_PairPicker.pairFound" : "launch_PairPicker.pairsFound") : ""}
            </p>
          </div>
          {addressStatus ? (
            <p role="status" className="px-3 py-2 text-sm text-mute">
              {tx(addressStatus === "invalid" ? "Paste a complete 0x address with 40 hexadecimal characters." :
                addressStatus === "listed" ? "Listed pair found. Select it below to continue." :
                  "This address is unavailable as a pair. Only listed pairs can be selected.")}
            </p>
          ) : null}
          <div className="max-h-80 overflow-y-auto overscroll-contain p-2">
            {addressStatus !== "invalid" ? groups.map((group) => (
              <div key={group.id} role="group" aria-label={tx(group.label)} className="mb-3 last:mb-0">
                <div className="mb-1.5 px-1 text-xs text-mute">{tx(group.label)}</div>
                <div className="grid gap-1.5 sm:grid-cols-2">{group.items.map(option)}</div>
              </div>
            )) : null}
            {found === 0 && !addressStatus ? <p className="px-1 py-6 text-center text-sm text-mute"><T k="launch_PairPicker.noPairMatchesThatTry" /></p> : null}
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
        {open ? t("launch_PairPicker.showFewerPairs") : pairCoins.size > 0 ? t("runtime.searchAllPairsIncludingOkpad", { v0: FIXED_QUOTE_ASSETS.length + pairCoins.size }) : t("runtime.searchAllPairsIncludingStocks", { v0: FIXED_QUOTE_ASSETS.length })}
      </button>
      <p className="mt-3 text-sm leading-relaxed text-mute">
        {tx("Only listed pairs that pass the available checks can be selected. No token is guaranteed safe.")}{" "}
        <a className={linkButton} href={APP_GITHUB_URL + "/blob/main/docs/pair-coins.md"} target="_blank" rel="noopener noreferrer">
          {tx("Pair-coin eligibility rules")}
        </a>
      </p>
    </ChoiceGroup>
  );
}
