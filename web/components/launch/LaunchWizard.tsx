"use client";

import { useEffect, useRef, useState } from "react";
import { ActionFeedback } from "@/components/ActionFeedback";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { LAUNCH_FEE_OKB } from "@/lib/config";
import { LAUNCH_STEPS, stepIndex } from "@/lib/launchForm";
import { linkButton, quietButton } from "./fields";
import { LaunchSuccess } from "./LaunchSuccess";
import { SetupNotice } from "./SetupNotice";
import { StepFees } from "./StepFees";
import { StepMarket } from "./StepMarket";
import { StepReview } from "./StepReview";
import { StepToken } from "./StepToken";
import { TokenPreview } from "./TokenPreview";
import { LAUNCH_HEADING_ID, type LaunchFormState } from "./useLaunchForm";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

export function LaunchWizard({
  launch,
  chainKey,
  account,
  okbBalance,
  usdPrices,
  pairCoins,
  deployed,
  launching,
  pendingHash,
  customSalt,
  userPickedSalt = false,
  okAddressMining = false,
  okAddressFallback = false,
  onCustomSalt,
  onSubmit,
  onConnect,
}: {
  launch: LaunchFormState;
  chainKey: ChainKey;
  account: `0x${string}` | null;
  okbBalance: bigint;
  usdPrices: Record<string, number>;
  pairCoins: ReadonlySet<string> | null;
  deployed: boolean;
  launching: boolean;
  pendingHash: string | null;
  customSalt: `0x${string}` | "";
  userPickedSalt?: boolean;
  okAddressMining?: boolean;
  okAddressFallback?: boolean;
  onCustomSalt: (salt: `0x${string}` | "") => void;
  onSubmit: () => void;
  onConnect: () => void;
}) {
  const { tx } = useLocale();
  const { form, step, note } = launch;
  const current = stepIndex(step);
  const [customSaltCleared, setCustomSaltCleared] = useState(false);

  // A custom address is worked out from the name, ticker and wallet, so it is void once one of them changes.
  const saltInputs = form.name.trim() + "\n" + form.symbol.trim() + "\n" + (account ?? "");
  const saltMadeFor = useRef(saltInputs);
  useEffect(() => {
    if (saltMadeFor.current === saltInputs) return;
    saltMadeFor.current = saltInputs;
    if (customSalt) {
      onCustomSalt("");
      if (userPickedSalt) setCustomSaltCleared(true);
    }
  }, [saltInputs, customSalt, onCustomSalt, userPickedSalt]);

  if (launch.launched) {
    return (
      <LaunchSuccess
        result={launch.launched}
        explorer={CHAINS[chainKey].explorer}
        onAgain={() => {
          onCustomSalt("");
          launch.reset();
        }}
      />
    );
  }

  // Ask for a wallet before the form. Filling it first only fails at the last step.
  if (!account) {
    return (
      <section className="max-w-xl pb-8" data-testid="launch-connect">
        <h1 className="font-display text-xl font-semibold tracking-tight text-white sm:text-2xl">Launch a token</h1>
        <p className="mt-2 text-sm leading-relaxed text-mute">Connect a wallet to launch your token. Nothing is sent until you press Launch token.</p>
        <button
          type="button"
          data-testid="launch-connect-button"
          onClick={onConnect}
          className="mt-5 rounded-lg bg-cta px-4 py-2.5 text-sm font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
        >
          Connect wallet
        </button>
      </section>
    );
  }

  const panels = {
    token: <StepToken launch={launch} />,
    market: <StepMarket launch={launch} usdPrices={usdPrices} pairCoins={pairCoins} account={account} okbBalance={okbBalance} />,
    fees: (
      <StepFees
        launch={launch}
        chainKey={chainKey}
        account={account}
        customSalt={userPickedSalt ? customSalt : ""}
        onCustomSalt={(salt) => {
          setCustomSaltCleared(false);
          onCustomSalt(salt);
        }}
        customSaltCleared={customSaltCleared}
      />
    ),
    review: (
      <StepReview
        launch={launch}
        chainKey={chainKey}
        account={account}
        usdPrices={usdPrices}
        hasCustomAddress={userPickedSalt}
        customSalt={customSalt}
        userPicked={userPickedSalt}
        okAddressMining={okAddressMining}
        okAddressFallback={okAddressFallback}
      />
    ),
  };
  const submitLabel = pendingHash ? tx(en.launch_LaunchWizard.checkMyEarlierLaunch) : account ? tx(en.launch_LaunchWizard.launchToken) : tx(en.launch_LaunchWizard.connectWalletToLaunch);
  const busyLabel = pendingHash ? tx(en.launch_LaunchWizard.waitingForXLayer) : tx(en.launch_LaunchWizard.launching);

  return (
    <div className="grid gap-6 pb-8 md:grid-cols-[minmax(0,1fr)_17rem] lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-8">
      <section className="min-w-0 rounded-2xl border border-line bg-card p-4 max-md:pb-24 sm:p-6">
        <h1 className="font-display text-xl font-semibold tracking-tight text-white sm:text-2xl"><T k="NotFoundPage.launchAToken" /></h1>
        <p className="mt-1 text-sm text-mute"><T k="launch_LaunchWizard.n1BillionSupplyLiquidityLocked" vars={{ v0: LAUNCH_FEE_OKB }} /></p>

        <nav aria-label={tx(en.launch_LaunchWizard.launchSteps)} className="mt-5">
          <ol className="grid grid-cols-4 gap-1.5 sm:gap-2">
            {LAUNCH_STEPS.map((item, index) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={item.id === step ? "step" : undefined}
                  onClick={() => launch.goTo(item.id)}
                  className={
                    "w-full border-t-2 pt-2 text-left text-sm transition-colors " +
                    (index === current ? "border-emerald font-medium text-ink" : index < current ? "border-emerald/45 text-mute hover:text-ink" : "border-white/[0.12] text-mute hover:text-ink")
                  }
                >
                  <span className="tabular mr-1">{index + 1}</span>{" "}
                  {tx(item.label)}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        {launch.setup ? <SetupNotice id={launch.setup} onClear={launch.reset} /> : null}
        {launch.restored ? (
          <p className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-mute"><T k="launch_LaunchWizard.weKeptYourDraftFrom" parts={{ t0: <button type="button" className={linkButton} onClick={launch.reset}>Start over</button> }} /></p>
        ) : null}

        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            // Enter moves between steps but never sends a launch.
            if (step !== "review") launch.next();
          }}
        >
          <h3 id={LAUNCH_HEADING_ID} tabIndex={-1} className="mb-5 mt-6 font-display text-lg font-semibold text-white outline-none">
            {tx(LAUNCH_STEPS[current]!.title)}
            <span className="sr-only"><T k="launch_LaunchWizard.stepOf" vars={{ v0: current + 1, v1: LAUNCH_STEPS.length }} /></span>
          </h3>
          {/* Every step stays mounted, so moving back and forth never loses what was typed. */}
          {LAUNCH_STEPS.map((item) => (
            <div key={item.id} hidden={item.id !== step} data-testid={"launch-step-" + item.id}>
              {panels[item.id]}
            </div>
          ))}

          {/* Phone: keep Continue above the bottom tab bar on the first screen. */}
          <div
            data-testid="launch-actions"
            className="mt-7 flex items-center gap-2 border-t border-white/[0.08] pt-4 max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(3.75rem+env(safe-area-inset-bottom))] max-md:z-20 max-md:mt-0 max-md:border-line max-md:bg-card max-md:px-3 max-md:py-3"
          >
            {current > 0 ? (
              <button type="button" className={quietButton + " px-5 py-2.5"} disabled={launching} onClick={launch.back}><T k="launch_LaunchWizard.back" /></button>
            ) : null}
            {step === "review" ? (
              <button
                type="button"
                data-testid="launch-submit"
                disabled={launching}
                aria-busy={launching}
                onClick={onSubmit}
                className="min-w-0 flex-1 rounded-lg bg-cta px-4 py-2.5 text-sm font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {launching ? busyLabel : submitLabel}
              </button>
            ) : (
              <button type="submit" data-testid="launch-next" className="min-w-0 flex-1 rounded-lg bg-cta px-4 py-2.5 text-sm font-semibold text-cta-ink transition-colors hover:bg-cta-hover sm:ml-auto sm:max-w-48"><T k="launch_LaunchWizard.continue" /></button>
            )}
          </div>
          <ActionFeedback note={note} testId="launch-feedback" />
          {pendingHash && !launching ? (
            <p className="mt-2 text-sm text-mute"><T k="launch_LaunchWizard.aLaunchYouSentEarlier" vars={{ v0: step === "review" ? null : (
                <button type="button" className={linkButton + " ml-3"} onClick={onSubmit}>
                  Check again
                </button>
              ) }} parts={{ t0: <a className={linkButton} href={CHAINS[chainKey].explorer + "/tx/" + pendingHash} target="_blank" rel="noopener noreferrer">View transaction</a> }} /></p>
          ) : null}
          {!deployed ? <p className="mt-2 text-sm text-mute"><T k="launch_LaunchWizard.launchingIsPausedUntilThe" /></p> : null}
        </form>
      </section>
      <TokenPreview form={form} account={account} usdPrices={usdPrices} />
    </div>
  );
}
