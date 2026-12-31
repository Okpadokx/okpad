import { T, Tx } from "@/components/T";
import Link from "@/components/LocaleLink";
import { BUILD_PAGE_ENABLED } from "@/lib/config";
import { formatOkb } from "@/lib/format";

/** Clear three-step launch guide, always kept visible on the homepage. */
export function LaunchSteps({ empty, launchFee, onLaunch }: { empty: boolean; launchFee: bigint | null; onLaunch: () => void }) {
  const steps = [
    { title: "home_LaunchSteps.connectAWallet" as const, body: "home_LaunchSteps.okxWalletMetamaskOrAny" as const },
    { title: "home_LaunchSteps.pickArtworkAndPair" as const, body: "home_LaunchSteps.pairWithOkbAStablecoin" as const },
    { title: "home_LaunchSteps.confirmLaunch" as const, body: "runtime.okbPlusGasDeploysTheToken" as const },
  ];
  return (
    <section
      aria-labelledby="launch-steps"
      data-testid="launch-steps"
      className="rounded-[10px] border border-line bg-card p-5 shadow-card sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-line pb-4">
        <h2 id="launch-steps" className="font-display text-base font-bold tracking-tight text-ink sm:text-lg">
          {empty ? <T k="home_LaunchSteps.noTokensYetLaunchThe" /> : <T k="home_LaunchSteps.launchYourOwnInThree" />}
        </h2>
        <button
          type="button"
          onClick={onLaunch}
          className="btn-chrome h-9 shrink-0 rounded-md px-4 font-display text-xs font-bold sm:h-10 sm:text-sm"
        >
          <T k="home_HomeIntro.launchAToken" />
        </button>
      </div>
      <ol className="mt-4 grid gap-4 md:grid-cols-3 md:gap-6">
        {steps.map((step, i) => (
          <li key={step.title} className="grid grid-cols-[24px_minmax(0,1fr)] items-baseline gap-2.5 md:block">
            <span aria-hidden="true" className="tabular text-2xl font-semibold leading-7 text-chrome">
              {i + 1}
            </span>
            <div className="md:mt-1">
              <h3 className="text-sm font-semibold text-ink"><T k={step.title} /></h3>
              <p className="mt-0.5 text-[13px] leading-relaxed text-mute">
                {step.body === "runtime.okbPlusGasDeploysTheToken" ? (
                  <T k="runtime.okbPlusGasDeploysTheToken" vars={{ v0: launchFee !== null ? formatOkb(launchFee) : "" }} />
                ) : (
                  <T k={step.body} />
                )}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {BUILD_PAGE_ENABLED ? (
        <p className="mt-5 border-t border-hairline pt-3.5 text-[13px] text-mute">
          <T k="home_LaunchSteps.notSureWhichSettings" />{" "}
          <Link href="/build" className="font-semibold text-ink underline decoration-white/25 underline-offset-4 hover:decoration-white/70">
            <T k="home_LaunchSteps.seeExampleSetups" />
          </Link>
        </p>
      ) : null}
    </section>
  );
}
