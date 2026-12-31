"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WalletClient } from "viem";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { useWalletSession } from "@/components/WalletSession";
import { ClaimSummary } from "@/components/earn/ClaimSummary";
import { DividendList } from "@/components/earn/DividendList";
import { EarnIntro } from "@/components/earn/EarnIntro";
import { FeeTokenList } from "@/components/earn/FeeTokenList";
import { ghostButton, pageTitle, primaryButton } from "@/components/earn/styles";
import { useUncollectedFees, useWalletDividends } from "@/components/earn/hooks";
import { lpLockerAbi } from "@/lib/abi";
import type { ChainKey } from "@/lib/chains";
import { mergeCollectTokens, ownsFeeToken, visibleExploreTokens } from "@/lib/config";
import { claimableNote, claimCreatorBalances, claimResultNote, collectPoolFees, combineQuoteFees, planCreatorClaims, plainCollectError, preflightPoolFees } from "@/lib/creatorClaims";
import { resolveDividendPool, syncDividendPoolRewards } from "@/lib/dividends";
import type { DividendRead } from "@/lib/earningsReads";
import { plainActionError } from "@/lib/formErrors";
import { getPublicClient, readCreatorFees, readCreatorQuoteFees, readLaunchpadState, type CreatorOkbFees, type CreatorQuoteFeesResult, type TokenRow } from "@/lib/rpc";
import { suiteForToken } from "@/lib/suites";
import { assertSelectedChain, type EthereumProvider } from "@/lib/wallet";

/** With no token on the site there is nothing to check. */
const NO_DIVIDENDS: DividendRead = { rows: [], paying: new Set(), failed: false };

export function EarnView({
  account,
  walletClient,
  provider,
  chainKey,
  creatorClaim,
  tokens,
  usdPrices,
  ready,
  deployed,
  onDone,
  onLaunch,
}: {
  account: `0x${string}` | null;
  walletClient: WalletClient | null;
  provider: EthereumProvider | null;
  chainKey: ChainKey;
  creatorClaim: CreatorOkbFees;
  tokens: TokenRow[];
  usdPrices: Record<string, number>;
  /** False until the token list was read once. */
  ready: boolean;
  deployed: boolean;
  onDone: () => void;
  onLaunch: () => void;
}) {
  const session = useWalletSession();
  // Internal pre-launch verification tokens are not listed publicly; claiming and collecting still cover them.
  const listed = useMemo(() => visibleExploreTokens(tokens), [tokens]);
  const mine = useMemo(() => listed.filter((t) => ownsFeeToken(t, account)), [listed, account]);
  const [reads, setReads] = useState(0);
  const dividends = useWalletDividends(chainKey, listed, account, reads);
  const uncollected = useUncollectedFees(chainKey, mine, account, reads);
  const [quoteFees, setQuoteFees] = useState<CreatorQuoteFeesResult | null>(null);

  useEffect(() => {
    setQuoteFees(null);
  }, [account, chainKey]);
  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    void readCreatorQuoteFees(chainKey, account).then((next) => {
      if (!cancelled) setQuoteFees(next);
    });
    return () => {
      cancelled = true;
    };
  }, [account, chainKey, reads]);

  const finished = useCallback(() => {
    setReads((n) => n + 1);
    onDone();
  }, [onDone]);

  const [earnNote, setEarnNote] = useState<ActionNote>(null);
  const [earnBusy, setEarnBusy] = useState<"" | "claim" | "collect">("");
  const earnLock = useRef(false);

  function report(message: string, tone: "info" | "success" | "error" = "info", detail?: string) {
    setEarnNote({ tone, message, detail });
  }

  async function collect() {
    if (!deployed) return report("Fee actions are paused until the network is ready. Try again in a moment.", "error");
    if (!walletClient || !account || !provider) { session.openLogin(); return report("Connect a wallet to collect fees.", "error"); }
    if (earnLock.current) return;
    earnLock.current = true;
    setEarnBusy("collect");
    report("Checking your pools for fees to collect…");
    let collected = 0;
    try {
      await assertSelectedChain(provider, chainKey);
      // The public snapshot leaves out internal verification tokens, but collecting still
      // covers them, so the collect targets come from the launchpad's full token list.
      // Merge rather than replace: an incomplete chain read (empty or partial list without an
      // error) must not drop tokens the page already loaded for this wallet.
      let pool: TokenRow[] = tokens;
      try {
        const fullState = await readLaunchpadState(chainKey);
        pool = mergeCollectTokens(tokens, fullState.tokens);
      } catch {
        /* fall back to the tokens already loaded */
      }
      // Only this wallet's own tokens (creator or fee recipient). Never fall back to every token on
      // the launchpad: a wallet with no tokens must not be asked to sign collects for other creators.
      const targets = pool.filter((t) => account && ownsFeeToken(t, account));
      if (targets.length === 0) throw new Error("This wallet has no tokens to collect fees for. Launch a token or be set as a fee recipient first.");
      const client = getPublicClient(chainKey);
      let syncedEarlyMessage: string | null = null;
      let lastRevert = "No pool fees to collect yet.";
      for (const token of targets) {
        const div = await resolveDividendPool(chainKey, token).catch(() => ({ enabled: false, pool: null, deployed: false }));
        if (div.enabled && div.deployed && div.pool) {
          try {
            const res = await syncDividendPoolRewards({ chainKey, walletClient, account, pool: div.pool, onConfirm: (detail) => report(`Confirm collecting ${token.symbol} fees in your wallet.`, "info", detail) });
            if (res.txHash) collected += 1;
            if (res.tooEarly) syncedEarlyMessage = res.message;
          } catch (err) {
            lastRevert = err instanceof Error ? err.message : lastRevert;
          }
          continue;
        }
        try {
          await preflightPoolFees({ client, account }, token);
        } catch (err) {
          lastRevert = err instanceof Error ? err.message : lastRevert;
          continue;
        }
        await collectPoolFees({ chainKey, client, walletClient, account, onConfirm: (detail) => report(`Confirm collecting ${token.symbol} fees in your wallet.`, "info", detail) }, token);
        collected += 1;
      }
      if (collected === 0) {
        if (syncedEarlyMessage) {
          report(syncedEarlyMessage, "success");
          finished();
          return;
        }
        throw new Error(lastRevert);
      }
      let parkedCount = 0;
      for (const token of targets) {
        try {
          const parked = (await client.readContract({
            address: suiteForToken(token).lpLocker,
            abi: lpLockerAbi,
            functionName: "pendingTokenFees",
            args: [token.address],
          })) as bigint;
          if (parked > 0n) parkedCount += 1;
        } catch {}
      }
      report(
        parkedCount > 0
          ? "Pool fees collected. Token-side fees on " + parkedCount + " pool(s) are parked until the 60s pool TWAP window is available (or chunked under TWAP protection)."
          : syncedEarlyMessage ?? "Pool fees collected.", "success");
      finished();
    } catch (err) {
      report(plainCollectError(err, collected, "Collecting fees failed. Try again."), "error");
      if (collected > 0) finished();
    } finally {
      earnLock.current = false;
      setEarnBusy("");
    }
  }

  async function claim() {
    if (!deployed) return report("Fee actions are paused until the network is ready. Try again in a moment.", "error");
    if (!walletClient || !account || !provider) { session.openLogin(); return report("Connect a wallet to claim your fees.", "error"); }
    if (earnLock.current) return;
    earnLock.current = true;
    setEarnBusy("claim");
    report("Checking your claimable fees…");
    try {
      await assertSelectedChain(provider, chainKey);
      const client = getPublicClient(chainKey);
      const [claimable, quoteFeeResult] = await Promise.all([
        readCreatorFees(chainKey, account),
        readCreatorQuoteFees(chainKey, account),
      ]);
      const readFailed = claimable.failed || quoteFeeResult.failed;
      const claims = planCreatorClaims(claimable, quoteFeeResult.rows);
      if (claims.length === 0) {
        if (claimable.failed) {
          report("Some fee balances could not be read. Try claiming again in a moment.", "error");
          return;
        }
        if (quoteFeeResult.failed) {
          report("Some quote-token fee balances could not be read. Try claiming again in a moment.", "error");
          return;
        }
        throw new Error("No creator fees to claim.");
      }
      const outcome = await claimCreatorBalances({ chainKey, client, walletClient, account }, claims, (message) => report(message));
      const result = claimResultNote(outcome, readFailed);
      report(result.message, result.tone);
      finished();
    } catch (err) {
      report(plainActionError(err, "Claiming fees failed. Try again."), "error");
    } finally {
      earnLock.current = false;
      setEarnBusy("");
    }
  }

  if (!account) return <EarnIntro onConnect={session.openLogin} />;

  const claimable = [
    ...(creatorClaim.total > 0n ? [{ symbol: "OKB", decimals: 18, amount: creatorClaim.total }] : []),
    ...combineQuoteFees(quoteFees?.rows ?? []),
  ];
  const readFailed = creatorClaim.failed || Boolean(quoteFees?.failed);
  const nothing = claimable.length === 0 && quoteFees !== null && !readFailed;

  // Nothing to claim and no token to earn from: launching one is the next step.
  const newcomer = nothing && ready && mine.length === 0;
  // Money for holders comes first when it is the only money there is, so "Nothing to claim yet" does not hide it.
  const holderFirst = newcomer && Boolean(dividends?.rows.length);
  const rewards = <DividendList chainKey={chainKey} data={dividends ?? (ready && listed.length === 0 ? NO_DIVIDENDS : null)} usdPrices={usdPrices} onClaimed={finished} />;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-9 pb-8 pt-2 sm:pt-4">
      <h1 className={pageTitle + " -mb-5"}>Your earnings</h1>
      {holderFirst ? rewards : null}
      <section aria-label="Creator fees" className="grid gap-x-10 gap-y-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <ClaimSummary rows={claimable} usdPrices={usdPrices} loading={quoteFees === null} failed={readFailed} note={claimableNote({ ...creatorClaim, failed: false })} />
        <div className="flex flex-wrap gap-2">
          {newcomer ? (
            <button type="button" onClick={onLaunch} className={(holderFirst ? ghostButton : primaryButton) + " flex-1 sm:flex-none"}>
              Launch a token
            </button>
          ) : (
            <button
              type="button"
              data-testid="earn-claim"
              disabled={earnBusy !== "" || nothing}
              aria-busy={earnBusy === "claim"}
              className={(nothing ? ghostButton : primaryButton) + " flex-1 sm:flex-none"}
              onClick={() => void claim()}
            >
              {earnBusy === "claim" ? "Claiming…" : "Claim to wallet"}
            </button>
          )}
          <button
            type="button"
            data-testid="earn-collect"
            disabled={earnBusy !== ""}
            aria-busy={earnBusy === "collect"}
            className={(nothing && !newcomer ? primaryButton : ghostButton) + " flex-1 sm:flex-none"}
            onClick={() => void collect()}
          >
            {earnBusy === "collect" ? "Collecting…" : "Collect from pools"}
          </button>
        </div>
        <div className="md:col-span-2 md:-mt-2">
          <p className="text-[13px] text-mute">
            New fees wait in each token&apos;s pool. Collect moves them here, then Claim sends them to your wallet.
          </p>
          <ActionFeedback note={earnNote} testId="earn-feedback" />
        </div>
      </section>

      <FeeTokenList tokens={mine} account={account} fees={uncollected} paying={dividends?.paying ?? null} ready={ready} />
      {holderFirst ? null : rewards}
    </div>
  );
}
