"use client";

/** Shown when a connected wallet is on another chain. The switch is the action; this is not an error. */
export function WrongNetworkNotice({ onSwitch }: { onSwitch: () => void }) {
  return (
    <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-3 pb-2 text-sm text-ink sm:px-4" role="status">
      This wallet is not on X Layer.
      <button
        type="button"
        className="tap rounded-lg border border-line px-2.5 text-sm text-ink hover:border-white/25"
        onClick={onSwitch}
      >
        Switch to X Layer
      </button>
    </div>
  );
}
