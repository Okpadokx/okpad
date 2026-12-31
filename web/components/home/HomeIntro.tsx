
/** Short plain-English header above the feed: what the site is, the facts that matter, and a prominent launch button. */
export function HomeIntro({
  onLaunch,
}: {
  onLaunch: (() => void) | null;
}) {
  return (
    <section
      aria-label="About OKPad"
      className="flex items-center justify-between gap-3 border-b border-line pb-3 pt-1 sm:items-end sm:gap-6 sm:pb-6 sm:pt-4"
    >
      <div className="min-w-0">
        <h1 className="font-display text-[28px] font-bold leading-[1.02] tracking-[-0.04em] text-ink sm:text-[54px]">
          Drop it.{" "}
          <em className="whitespace-nowrap font-serif-editorial text-[33px] font-normal italic tracking-[-0.01em] text-chrome sm:text-[62px]">
            Trade it.
          </em>
        </h1>
      </div>
      {onLaunch ? (
        <button
          type="button"
          onClick={onLaunch}
          className="btn-chrome h-10 shrink-0 whitespace-nowrap rounded-md px-3.5 font-display text-[13px] font-bold tracking-tight sm:h-12 sm:px-6 sm:text-[15px]"
        >
          Launch a token →
        </button>
      ) : null}
    </section>
  );
}
