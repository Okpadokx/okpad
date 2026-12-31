"use client";

export function WatchButton({
  name,
  watched,
  onToggle,
  className = "",
}: {
  name: string;
  watched: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={(watched ? "Remove " : "Add ") + name + (watched ? " from watchlist" : " to watchlist")}
      aria-pressed={watched}
      onClick={onToggle}
      className={`inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${watched ? "text-emerald" : "text-mute hover:text-ink"} ${className}`}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z"
          fill={watched ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
