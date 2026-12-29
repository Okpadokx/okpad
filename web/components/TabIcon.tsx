export type AppTab = "explore" | "launch" | "trade" | "earn" | "burn";

export function TabIcon({ id, active }: { id: AppTab; active: boolean }) {
  const stroke = active ? "#00E38A" : "#8B93A7";
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {id === "explore" ? <circle cx="8" cy="8" r="4.5" fill="none" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "explore" ? <path d="M11.4 11.4 15 15" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "launch" ? <path d="M9 3.5v11M3.5 9h11" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "trade" ? <path d="M4 12.5 8 7.5l3 2.5 3-5" fill="none" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "earn" ? <rect x="3.5" y="5" width="11" height="8" rx="1.5" fill="none" stroke={stroke} strokeWidth="1.4" /> : null}
      {id === "burn" ? <path d="M9 3.5c2 2.2 3.5 3.6 3.5 6A3.5 3.5 0 0 1 5.5 9.5c0-1.4.7-2.4 1.6-3.4.3 1 .8 1.6 1.4 2 .2-1.6.4-3 .5-4.6Z" fill="none" stroke={stroke} strokeWidth="1.3" /> : null}
    </svg>
  );
}
