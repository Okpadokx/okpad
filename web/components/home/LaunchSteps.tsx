"use client";

import { formatOkb } from "@/lib/format";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

/** Clear three-step launch guide, always kept visible on the homepage. */
export function LaunchSteps({ empty, launchFee, onLaunch }: { empty: boolean; launchFee: bigint | null; onLaunch: () => void }) {
  const { t, tx } = useLocale();
  const steps = [
    { title: en.home_LaunchSteps.connectAWallet, body: en.home_LaunchSteps.okxWalletMetamaskOrAny },
    { title: en.home_LaunchSteps.pickArtworkAndPair, body: en.home_LaunchSteps.pairWithOkbAStablecoin },
    {
      title: en.home_LaunchSteps.confirmLaunch,
      body:
        launchFee !== null
          ? t("runtime.okbPlusGasDeploysTheToken", { v0: formatOkb(launchFee) })
          : t("runtime.deploysTheTokenAndItsUniswap", { v0: "" }),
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
          {empty ? tx(en.home_LaunchSteps.noTokensYetLaunchThe) : tx(en.home_LaunchSteps.launchYourOwnInThree)}
        </h2>
        <button
          type="button"
          onClick={onLaunch}
          className="btn-chrome h-9 shrink-0 rounded-md px-4 font-display text-xs font-bold sm:h-10 sm:text-sm"
        ><T k="home_HomeIntro.launchAToken" /></button>
      </div>
      <ol className="mt-4 grid gap-4 md:grid-cols-3 md:gap-6">
        {steps.map((step, i) => (
          <li key={tx(step.title)} className="grid grid-cols-[24px_minmax(0,1fr)] items-baseline gap-2.5 md:block">
            <span aria-hidden="true" className="tabular text-2xl font-semibold leading-7 text-chrome">
              {i + 1}
            </span>
            <div className="md:mt-1">
              <h3 className="text-sm font-semibold text-ink">{tx(step.title)}</h3>
              <p className="mt-0.5 text-[13px] leading-relaxed text-mute">{tx(step.body)}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
