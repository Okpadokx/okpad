"use client";

import { useEffect, useRef, useState } from "react";
import { ActionFeedback } from "@/components/ActionFeedback";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { LAUNCH_STEPS, stepIndex } from "@/lib/launchForm";
import { linkButton, quietButton } from "./fields";
import { LaunchSuccess } from "./LaunchSuccess";
import { SetupNotice } from "./SetupNotice";
import { StepFees } from "./StepFees";
import { StepMarket } from "./StepMarket";
import { StepToken } from "./StepToken";
import { TokenPreview } from "./TokenPreview";
import { LAUNCH_HEADING_ID, type LaunchFormState } from "./useLaunchForm";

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
    fees: (
      <div className="grid gap-7">
      <StepMarket launch={launch} usdPrices={usdPrices} pairCoins={pairCoins} account={account} okbBalance={okbBalance} />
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
      </div>
    ),
  };
  const submitLabel = pendingHash ? "Check my earlier launch" : account ? "Launch token" : "Connect wallet to launch";
  const busyLabel = pendingHash ? "Waiting for X Layer…" : "Launching…";

  return (
    <div className="grid gap-6 pb-8 md:grid-cols-[15rem_minmax(0,1fr)] lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-8">
      <section className="min-w-0 rounded-2xl border border-line bg-card p-4 max-md:order-1 max-md:pb-24 sm:p-6 md:order-2">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="font-display text-xl font-semibold tracking-tight text-white sm:text-2xl">{LAUNCH_STEPS[current]!.title}</h1>
          <p className="text-sm text-mute" data-testid="launch-step-count">Step {current + 1} of {LAUNCH_STEPS.length}</p>
        </div>


        {launch.setup ? <SetupNotice id={launch.setup} onClear={launch.reset} /> : null}
        {launch.restored ? (
          <p className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-mute">
            We kept your draft from last time.
            <button type="button" className={linkButton} onClick={launch.reset}>
              Start over
            </button>
          </p>
        ) : null}

        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            // Enter moves between steps but never sends a launch.
            if (step !== "fees") launch.next();
          }}
        >
          <h3 id={LAUNCH_HEADING_ID} tabIndex={-1} className="sr-only">
            {LAUNCH_STEPS[current]!.title}, step {current + 1} of {LAUNCH_STEPS.length}
          </h3>
          {/* Every step stays mounted, so moving back and forth never loses what was typed. */}
          {LAUNCH_STEPS.map((item) => (
            <div key={item.id} hidden={item.id !== step} className="mt-6" data-testid={"launch-step-" + item.id}>
              {panels[item.id]}
            </div>
          ))}

          {/* Phone: keep Continue above the bottom tab bar on the first screen. */}
          <div
            data-testid="launch-actions"
            className="mt-7 flex items-center gap-2 border-t border-white/[0.08] pt-4 max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(3.75rem+env(safe-area-inset-bottom))] max-md:z-20 max-md:mt-0 max-md:border-line max-md:bg-card max-md:px-3 max-md:py-3"
          >
            {current > 0 ? (
              <button type="button" className={quietButton + " px-5 py-2.5"} disabled={launching} onClick={launch.back}>
                Back
              </button>
            ) : null}
            {step === "fees" ? (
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
              <button type="submit" data-testid="launch-next" className="min-w-0 flex-1 rounded-lg bg-cta px-4 py-2.5 text-sm font-semibold text-cta-ink transition-colors hover:bg-cta-hover sm:ml-auto sm:max-w-48">
                Continue
              </button>
            )}
          </div>
          <ActionFeedback note={note} testId="launch-feedback" />
          {pendingHash && !launching ? (
            <p className="mt-2 text-sm text-mute">
              A launch you sent earlier hasn&apos;t been confirmed yet.{" "}
              <a className={linkButton} href={CHAINS[chainKey].explorer + "/tx/" + pendingHash} target="_blank" rel="noopener noreferrer">
                View transaction
              </a>
              {step === "fees" ? null : (
                <button type="button" className={linkButton + " ml-3"} onClick={onSubmit}>
                  Check again
                </button>
              )}
            </p>
          ) : null}
          {!deployed ? <p className="mt-2 text-sm text-mute">Launching is paused until the network is ready.</p> : null}
        </form>
      </section>
      <TokenPreview form={form} account={account} />
    </div>
  );
}
