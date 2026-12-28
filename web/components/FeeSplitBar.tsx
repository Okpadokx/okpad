export function FeeSplitBar({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? "grid gap-1.5" : "grid gap-2"}>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-raised" aria-hidden="true">
        <span className="h-full bg-lime" style={{ width: "70%" }} />
        <span className="h-full bg-emerald" style={{ width: "10%" }} />
        <span className="h-full bg-ink/80" style={{ width: "20%" }} />
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-mute">
        <span>
          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-lime" />
          70% Creator
        </span>
        <span>
          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-emerald" />
          10% Treasury
        </span>
        <span>
          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-ink/80" />
          20% Buyback
        </span>
      </div>
    </div>
  );
}
