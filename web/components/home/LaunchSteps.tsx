import { formatOkb } from "@/lib/format";

/** How to launch, shown on its own when nothing is listed and under the feed while it is short. */
export function LaunchSteps({ empty, launchFee, onLaunch }: { empty: boolean; launchFee: bigint | null; onLaunch: () => void }) {
  const steps = [
    { title: "Connect a wallet", body: "Any EVM wallet works, such as OKX Wallet or MetaMask. You need some OKB on X Layer." },
    { title: "Describe the token", body: "Add a name, ticker and artwork, then pick a pair: OKB, a stablecoin or a wrapped stock." },
    {
      title: "Confirm the launch",
      body: `${launchFee !== null ? formatOkb(launchFee) + " OKB plus gas. " : ""}The launch creates the token and its Uniswap V3 pool, and locks the liquidity. Trading is open right after.`,
    },
  ];
  return (
    <section aria-labelledby="launch-steps" data-testid="launch-steps" className="rounded-xl border border-line bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h2 id="launch-steps" className="font-display text-lg font-semibold text-ink">
          {empty ? "No tokens yet. Launch the first one in three steps." : "Launch your own in three steps"}
        </h2>
        <button
          type="button"
          onClick={onLaunch}
          className={`h-10 rounded-lg px-4 text-sm font-semibold ${empty ? "bg-cta text-cta-ink hover:bg-cta-hover" : "border border-line text-ink hover:border-white/25"}`}
        >
          Open the launch form
        </button>
      </div>
      <ol className="mt-5 grid gap-5 md:grid-cols-3 md:gap-8">
        {steps.map((step, i) => (
          <li key={step.title} className="flex gap-3.5 md:block">
            <span aria-hidden="true" className="font-display text-2xl font-semibold leading-7 text-emerald">
              {i + 1}
            </span>
            <div className="md:mt-1.5">
              <h3 className="text-sm font-semibold leading-7 text-ink md:leading-normal">{step.title}</h3>
              <p className="mt-0.5 max-w-prose text-sm leading-relaxed text-mute">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
