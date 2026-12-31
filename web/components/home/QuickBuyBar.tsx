"use client";

import { useState } from "react";
import { QUICK_BUY_AMOUNTS, QUICK_BUY_SLIPPAGES, quickBuyAmount, type QuickBuySettings } from "@/lib/quickBuy";

const option = "h-9 rounded-lg border px-2.5 text-[13px] tabular transition-colors sm:h-8";

/** Amount and slippage for quick buy. On screen only while it is turned on. */
export function QuickBuyBar({ settings, onChange }: { settings: QuickBuySettings; onChange: (next: QuickBuySettings) => void }) {
  const preset = QUICK_BUY_AMOUNTS.includes(settings.okb);
  const [typed, setTyped] = useState(preset ? "" : settings.okb);
  const invalid = typed.trim() !== "" && quickBuyAmount(typed) === null;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-mute" data-testid="quick-buy-bar">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick buy amount in OKB">
        <span className="mr-1">Amount in OKB</span>
        {QUICK_BUY_AMOUNTS.map((okb) => (
          <button
            key={okb}
            type="button"
            aria-pressed={settings.okb === okb}
            className={`${option} ${settings.okb === okb ? "border-ink bg-white/10 text-ink" : "border-line hover:border-white/25 hover:text-ink"}`}
            onClick={() => {
              setTyped("");
              onChange({ ...settings, okb });
            }}
          >
            {okb}
          </button>
        ))}
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-label="Custom amount in OKB"
          aria-invalid={invalid || undefined}
          placeholder="Custom"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            const okb = quickBuyAmount(event.target.value);
            if (okb) onChange({ ...settings, okb });
          }}
          className={`${option} w-[76px] text-ink ${invalid ? "border-sell" : preset ? "border-line" : "border-ink"}`}
        />
      </div>
      <label className="flex items-center gap-2">
        Slippage
        <select
          className="h-9 rounded-lg border border-line bg-card pl-2 pr-1 text-[13px] text-ink sm:h-8"
          value={settings.slippage}
          onChange={(event) => onChange({ ...settings, slippage: event.target.value })}
        >
          {QUICK_BUY_SLIPPAGES.map((value) => (
            <option key={value} value={value}>{value}%</option>
          ))}
        </select>
      </label>
      <p className="text-xs">You confirm each buy in your wallet.</p>
    </div>
  );
}
