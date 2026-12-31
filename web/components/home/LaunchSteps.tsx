import Link from "@/components/LocaleLink";
import { BUILD_PAGE_ENABLED } from "@/lib/config";
import { formatOkb } from "@/lib/format";
import { T } from "@/components/T";
import { useLocale } from "@/components/LocaleProvider";

/** Clear three-step launch guide, always kept visible on the homepage. */
export function LaunchSteps({ empty, launchFee, onLaunch }: { empty: boolean; launchFee: bigint | null; onLaunch: () => void }) {
  const { t } = useLocale();
  const steps = [
    { title: "Connect a wallet", body: "OKX Wallet, MetaMask, or any EVM wallet with OKB on X Layer." },
    { title: "Pick artwork and pair", body: "Pair with OKB, a stablecoin, or a wrapped stock. Turn on holder rewards if you want." },
    {
      title: "Confirm launch",
      body: `${launchFee !== null ? formatOkb(launchFee) + " OKB plus gas. " : ""}Deploys the token and its Uniswap V3 pool, and locks liquidity forever.`,
    },
  ];
  return (
    <section
      aria-labelledby="launch-steps"
      data-testid="launch-steps"
      className="rounded-[10px] border border-line bg-card p-5 shadow-card sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-line pb-4">
        <h2 id="launch-steps" className="font-display text-base font-bold tracking-tight text-ink sm:text-lg">
          {empty ? t("No tokens yet. Launch the first one in three steps.") : t("Launch your own in three steps")}
        </h2>
        <button
          type="button"
          onClick={onLaunch}
          className="btn-chrome h-9 shrink-0 rounded-md px-4 font-display text-xs font-bold sm:h-10 sm:text-sm"
        >
          <T>Launch a token →</T>
        </button>
      </div>
      <ol className="mt-4 grid gap-4 md:grid-cols-3 md:gap-6">
        {steps.map((step, i) => (
          <li key={step.title} className="grid grid-cols-[24px_minmax(0,1fr)] items-baseline gap-2.5 md:block">
            <span aria-hidden="true" className="tabular text-2xl font-semibold leading-7 text-chrome">
              {i + 1}
            </span>
            <div className="md:mt-1">
              <h3 className="text-sm font-semibold text-ink">{step.title}</h3>
              <p className="mt-0.5 text-[13px] leading-relaxed text-mute">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
      {BUILD_PAGE_ENABLED ? (
        <p className="mt-5 border-t border-hairline pt-3.5 text-[13px] text-mute">
          <T>Not sure which settings to pick?{" "}
          <Link href="/build" className="font-semibold text-ink underline decoration-white/25 underline-offset-4 hover:decoration-white/70">
            See example setups
          </Link></T>
        </p>
      ) : null}
    </section>
  );
}
