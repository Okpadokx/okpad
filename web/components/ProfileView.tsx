"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { isAddress, recoverMessageAddress, type Address } from "viem";
import { resolveDividendPool, syncDividendPoolRewards } from "@/lib/dividends";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { useWalletSession } from "@/components/WalletSession";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { ClaimSummary } from "@/components/earn/ClaimSummary";
import { DividendList } from "@/components/earn/DividendList";
import { useWalletDividends } from "@/components/earn/hooks";
import { primaryButton } from "@/components/earn/styles";
import { CreatedTokens } from "@/components/profile/CreatedTokens";
import { FeeTokens } from "@/components/profile/FeeTokens";
import { Holdings } from "@/components/profile/Holdings";
import { NoProfile } from "@/components/profile/NoProfile";
import { ProfileActivity } from "@/components/profile/ProfileActivity";
import { ProfileEditor } from "@/components/profile/ProfileEditor";
import { ProfileHeader } from "@/components/profile/ProfileHeader";
import { contractsReady, mergeCollectTokens, visibleExploreTape, visibleExploreTokens } from "@/lib/config";
import {
  emptyProfile,
  isOwnershipMessage,
  ownershipMessage,
  readLocalProfile,
  sanitizeProfile,
  writeLocalProfile,
  type LocalProfile,
} from "@/lib/profile";
import {
  claimableNote,
  claimCreatorBalances,
  claimResultNote,
  collectPoolFees,
  combineQuoteFees,
  planCreatorClaims,
  plainCollectError,
  preflightPoolFees,
} from "@/lib/creatorClaims";
import {
  getPublicClient,
  mapWithConcurrency,
  readCreatorFees,
  readCreatorQuoteFees,
  readLaunchpadState,
  readOkbBalance,
  readTokenBalance,
  readTradeTape,
  type CreatorOkbFees,
  type TokenRow,
  type TradeTapeItem,
} from "@/lib/rpc";
import { fetchWalletSnapshot } from "@/lib/snapshotClient";
import { signOkpadMessage } from "@/lib/txGuard";
import { assertSelectedChain, walletErrorMessage } from "@/lib/wallet";
import { CHAINS } from "@/lib/chains";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

const NO_CREATOR_FEES: CreatorOkbFees = { total: 0n, rows: [], failed: false };

export function ProfileView({ rawAddress }: { rawAddress?: string }) {
  const { tx } = useLocale();
  const wallet = useWalletSession();
  const target = rawAddress ?? wallet.account ?? "";
  const valid = Boolean(target && isAddress(target));
  const address = valid ? (target as Address) : null;
  const own = Boolean(address && wallet.account && wallet.account.toLowerCase() === address.toLowerCase());
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  // Null until the balances were read.
  const [holdings, setHoldings] = useState<{ token: TokenRow; balance: bigint }[] | null>(null);
  const [holdingsPartial, setHoldingsPartial] = useState(false);
  const [claimable, setClaimable] = useState<CreatorOkbFees>(NO_CREATOR_FEES);
  const [feesRead, setFeesRead] = useState(false);
  const [claimableQuotes, setClaimableQuotes] = useState<{ symbol: string; decimals: number; amount: bigint }[]>([]);
  const [quotesRead, setQuotesRead] = useState<"no" | "yes" | "failed">("no");
  const [usdPrices, setUsdPrices] = useState<Record<string, number>>({});
  const [dividendReads, setDividendReads] = useState(0);
  const [tape, setTape] = useState<TradeTapeItem[]>([]);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<LocalProfile>(emptyProfile());
  const [owned, setOwned] = useState(false);
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState("");
  const [claimNote, setClaimNote] = useState<ActionNote>(null);
  const [claimBusy, setClaimBusy] = useState(false);
  const claimLock = useRef(false);

  useEffect(() => {
    if (!address) return;
    const local = readLocalProfile(address);
    setProfile(local);
    if (local.signature && local.signedMessage && isOwnershipMessage(local.signedMessage, address)) {
      recoverMessageAddress({ message: local.signedMessage, signature: local.signature as `0x${string}` })
        .then((recovered) => setOwned(recovered.toLowerCase() === address.toLowerCase()))
        .catch(() => setOwned(false));
    } else {
      setOwned(false);
    }
  }, [address]);

  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    // Another wallet's figures must not show while this one loads.
    setBalance(null);
    setHoldings(null);
    setHoldingsPartial(false);
    setClaimable(NO_CREATOR_FEES);
    setFeesRead(false);
    setTape([]);
    setClaimNote(null);
    setStatus("");
    (async () => {
      try {
        const [state, okb] = await Promise.all([
          fetchWalletSnapshot(wallet.chainKey, address).catch(() => readLaunchpadState(wallet.chainKey)),
          readOkbBalance(wallet.chainKey, address).catch(() => null),
        ]);
        if (cancelled) return;
        setReady(true);
        // Internal pre-launch verification tokens stay off profile pages, including when the
        // snapshot API is unavailable and the browser reads the launchpad directly.
        const publicTokens = visibleExploreTokens(state.tokens);
        setTokens(publicTokens);
        const okbUsd = publicTokens.find((t) => t.quoteSymbol === "OKB" && t.quoteUsd > 0)?.quoteUsd;
        setUsdPrices({ ...(okbUsd ? { OKB: okbUsd } : {}), ...("quoteUsdPrices" in state ? state.quoteUsdPrices : {}) });
        setBalance(okb);
        const balances = await mapWithConcurrency(publicTokens, 6, (token) =>
          readTokenBalance(wallet.chainKey, token.address, address).catch(() => null),
        );
        if (cancelled) return;
        setHoldings(publicTokens.flatMap((token, i) => (balances[i] ? [{ token, balance: balances[i] }] : [])));
        setHoldingsPartial(balances.includes(null));
        const [fees, trades] = await Promise.all([
          readCreatorFees(wallet.chainKey, address).catch(() => ({ ...NO_CREATOR_FEES, failed: true })),
          readTradeTape(wallet.chainKey, publicTokens).catch(() => []),
        ]);
        if (cancelled) return;
        setClaimable(fees);
        setFeesRead(true);
        setTape(visibleExploreTape(trades.filter((item) => item.trader.toLowerCase() === address.toLowerCase()), state.tokens));
      } catch {
        if (!cancelled) {
          setReady(true);
          setHoldings((current) => current ?? []);
          setHoldingsPartial(true);
          setStatus("Could not load this wallet profile right now.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address, wallet.chainKey]);

  const created = useMemo(
    () => (address ? tokens.filter((token) => token.creator.toLowerCase() === address.toLowerCase()) : []),
    [tokens, address],
  );
  const feeTokens = useMemo(
    () => (address ? tokens.filter((token) => token.feeRecipient.toLowerCase() === address.toLowerCase()) : []),
    [tokens, address],
  );
  const dividends = useWalletDividends(wallet.chainKey, tokens, own ? address : null, dividendReads);

  async function saveProfile() {
    if (!address || !own) return;
    try {
      const clean = sanitizeProfile(profile);
      writeLocalProfile(address, clean);
      setProfile(clean);
      setEditing(false);
      setStatus("Profile saved on this device.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : tx(en.ProfileView.couldNotSaveProfile));
    }
  }

  async function signOwnership() {
    if (!address || !own || !wallet.walletClient) return setStatus("Connect this wallet to verify ownership.");
    try {
      const message = ownershipMessage(address);
      const signature = await signOkpadMessage(wallet.walletClient, address, message);
      const recovered = await recoverMessageAddress({ message, signature: signature as `0x${string}` });
      if (recovered.toLowerCase() !== address.toLowerCase()) throw new Error("Signature does not match this wallet.");
      const next = writeLocalProfile(address, { ...profile, signature, signedMessage: message });
      setProfile(next);
      setOwned(true);
      setStatus("Wallet ownership verified.");
    } catch (err) {
      setStatus(walletErrorMessage(err, "Could not verify wallet ownership."));
    }
  }

  const refreshClaimableQuotes = useCallback(async (blockNumber?: bigint) => {
    if (!address || !contractsReady(wallet.chainKey)) {
      setClaimableQuotes([]);
      return;
    }
    const { rows, failed } = await readCreatorQuoteFees(wallet.chainKey, address, blockNumber);
    setClaimableQuotes(combineQuoteFees(rows));
    setQuotesRead(failed ? "failed" : "yes");
  }, [address, wallet.chainKey]);

  useEffect(() => {
    setQuotesRead("no");
    setClaimableQuotes([]);
    void refreshClaimableQuotes();
  }, [refreshClaimableQuotes]);

  function note(message: string, tone: "info" | "success" | "error" = "success") {
    setClaimNote({ tone, message });
  }

  async function collectAndClaim() {
    if (!own || !wallet.account || !wallet.walletClient || !wallet.provider) {
      wallet.openLogin(); note("Connect this wallet to collect and claim fees.", "error"); return;
    }
    if (!contractsReady(wallet.chainKey)) {
      note("Fee claiming is not active on this network yet.", "error"); return;
    }
    if (claimLock.current) return;
    claimLock.current = true;
    setClaimBusy(true);
    note("Checking your fees…", "info");
    let collected = 0;
    try {
      await assertSelectedChain(wallet.provider, wallet.chainKey);
      const client = getPublicClient(wallet.chainKey);
      const fees = { chainKey: wallet.chainKey, client, walletClient: wallet.walletClient, account: wallet.account };
      // Collect from the launchpad's full token list so fees on tokens that are not
      // listed publicly (internal verification tokens) can still be collected here.
      // Merge rather than replace: an incomplete chain read (empty or partial list without an
      // error) must not drop fee tokens this profile already loaded.
      let collectTokens = feeTokens;
      try {
        const fullState = await readLaunchpadState(wallet.chainKey);
        const chainFeeTokens = fullState.tokens.filter(
          (token) => token.feeRecipient.toLowerCase() === wallet.account!.toLowerCase(),
        );
        collectTokens = mergeCollectTokens(feeTokens, chainFeeTokens);
      } catch {
        /* fall back to the tokens already loaded for this profile */
      }
      for (const token of collectTokens) {
        const div = await resolveDividendPool(wallet.chainKey, token).catch(() => ({ enabled: false, pool: null, deployed: false }));
        if (div.enabled && div.deployed && div.pool) {
          try {
            const synced = await syncDividendPoolRewards({
              chainKey: wallet.chainKey,
              walletClient: wallet.walletClient,
              account: wallet.account,
              pool: div.pool,
              onConfirm: (detail) => setClaimNote({ tone: "info", message: `Confirm collecting ${token.symbol} fees in your wallet.`, detail }),
            });
            if (synced.txHash) collected += 1;
          } catch {
            continue;
          }
          continue;
        }
        try {
          await preflightPoolFees(fees, token);
        } catch {
          continue;
        }
        await collectPoolFees({ ...fees, onConfirm: (detail) => setClaimNote({ tone: "info", message: `Confirm collecting ${token.symbol} fees in your wallet.`, detail }) }, token);
        collected += 1;
      }
      const [okbFees, quoteFees] = await Promise.all([
        readCreatorFees(wallet.chainKey, wallet.account),
        // Tokens paired with an ERC-20 quote accrue creator fees in that quote token.
        readCreatorQuoteFees(wallet.chainKey, wallet.account),
      ]);
      const readFailed = okbFees.failed || quoteFees.failed;
      const claims = planCreatorClaims(okbFees, quoteFees.rows);
      const outcome = await claimCreatorBalances(fees, claims, (message) => note(message, "info"));
      const lastClaimBlock = outcome.lastBlock;
      if (claims.length > 0) {
        const result = claimResultNote(outcome, readFailed);
        note(result.message, result.tone);
      } else if (readFailed) {
        note((collected > 0 ? "Pool fees collected, but some" : "Some") + " fee balances could not be read. Try claiming again in a moment.", "error");
      } else {
        note(collected > 0 ? "Pool fees collected. No creator fees are claimable yet." : "There are no fees to collect or claim yet.", collected > 0 ? "success" : "info");
      }
      try {
        await refreshClaimableQuotes(lastClaimBlock);
      } catch {
        /* best-effort post-claim UI refresh */
      }
      try {
        setClaimable(await readCreatorFees(wallet.chainKey, wallet.account, lastClaimBlock));
      } catch {
        /* best-effort post-claim UI refresh */
      }
    } catch (err) {
      note(plainCollectError(err, collected, "Collecting and claiming fees failed. Try again."), "error");
    } finally {
      claimLock.current = false;
      setClaimBusy(false);
    }
  }

  // "Connected 0x…" repeats the wallet button.
  const banner = status || (/^Connected\b/i.test(wallet.status.trim()) ? "" : wallet.status);
  const claimRows = [
    ...(claimable.total > 0n ? [{ symbol: en.HolderDividendsPanel.okb, decimals: 18, amount: claimable.total }] : []),
    ...claimableQuotes,
  ];

  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title={tx(en.LaunchApp.profile)} />
      <main className="mx-auto min-w-0 max-w-6xl px-3 pb-10 pt-5 sm:px-4 sm:pt-7">
        {banner ? (
          <p className="mb-5 rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink" role="status">
            {tx(banner)}
          </p>
        ) : null}

        {!address ? (
          <NoProfile invalid={Boolean(target)} onConnect={wallet.openLogin} />
        ) : (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-10">
            <div>
              <ProfileHeader
                address={address}
                chainKey={wallet.chainKey}
                profile={profile}
                own={own}
                owned={owned}
                editing={editing}
                onEdit={() => setEditing((v) => !v)}
                onVerify={() => void signOwnership()}
                balance={balance}
                okbUsd={usdPrices.OKB ?? 0}
                holdings={holdings}
                created={ready ? created.length : null}
                feeTokens={feeTokens}
              />
              {own && editing ? <ProfileEditor profile={profile} onChange={setProfile} onSave={() => void saveProfile()} onCancel={() => setEditing(false)} /> : null}
            </div>

            {own && (feeTokens.length > 0 || claimRows.length > 0 || claimable.failed || quotesRead === "failed") ? (
              <section aria-label={tx(en.ProfileView.creatorFees)} className="grid gap-x-10 gap-y-4 rounded-xl border border-line bg-card p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                <ClaimSummary
                  compact
                  rows={claimRows}
                  usdPrices={usdPrices}
                  loading={!feesRead || quotesRead === "no"}
                  failed={claimable.failed || quotesRead === "failed"}
                  note={claimableNote({ ...claimable, failed: false })}
                />
                <button
                  type="button"
                  className={primaryButton + " w-full sm:w-auto"}
                  onClick={() => void collectAndClaim()}
                  disabled={claimBusy}
                  aria-busy={claimBusy}
                  data-testid="profile-claim"
                >
                  {claimBusy ? tx(en.ProfileView.collectingAndClaiming) : tx(en.ProfileView.collectAndClaim)}
                </button>
                <div className="md:col-span-2 empty:hidden">{claimNote ? <ActionFeedback note={claimNote} testId="profile-claim-feedback" /> : null}</div>
              </section>
            ) : null}

            <CreatedTokens tokens={created} chainKey={wallet.chainKey} own={own} ready={ready} />

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-10 lg:grid-cols-2">
              <Holdings rows={holdings} partial={holdingsPartial} own={own} />
              <ProfileActivity created={created} trades={tape} tokens={tokens} explorer={CHAINS[wallet.chainKey].explorer} ready={ready} />
            </div>

            {feeTokens.length > 0 ? <FeeTokens tokens={feeTokens} /> : null}
            {own && dividends && (dividends.rows.length > 0 || dividends.failed) ? (
              <DividendList chainKey={wallet.chainKey} data={dividends} usdPrices={usdPrices} onClaimed={() => setDividendReads((n) => n + 1)} />
            ) : null}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
