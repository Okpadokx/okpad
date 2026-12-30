export function FeeSplitBar({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? "grid gap-1.5" : "grid gap-2"}>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-raised" aria-hidden="true">
        <span className="h-full bg-chrome" style={{ width: "70%" }} />
        <span className="h-full bg-emerald" style={{ width: "10%" }} />
        <span className="h-full bg-ink/80" style={{ width: "20%" }} />
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-mute">
        <span>70% Creator</span>
        <span>10% Treasury</span>
        <span>20% Buyback</span>
      </div>
    </div>
  );
}
