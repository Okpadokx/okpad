"use client";

import { bufferedContractGas } from "@/lib/gasBuffer";
import { waitForSuccessfulReceipt } from "@/lib/receipts";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import Link from "next/link";
import { isAddress, recoverMessageAddress, type Address } from "viem";
import { HolderDividendsPanel } from "@/components/HolderDividendsPanel";
import { resolveDividendPool, syncDividendPoolRewards } from "@/lib/dividends";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { TokenAvatar } from "@/components/TokenAvatar";
import { useWalletSession } from "@/components/WalletSession";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { plainActionError } from "@/lib/formErrors";
import { FEE_ROUTER_ADDRESS, LP_LOCKER_ADDRESS, contractsReady, mergeCollectTokens, visibleExploreTape, visibleExploreTokens } from "@/lib/config";
import { formatOkb, formatTokens, formatUsdCompact, pillAddr } from "@/lib/format";
import { parseMetadata } from "@/lib/metadata";
import {
  emptyProfile,
  ownershipMessage,
  readLocalProfile,
  sanitizeProfile,
  writeLocalProfile,
  type LocalProfile,
} from "@/lib/profile";
import { feeRouterAbi, lpLockerAbi } from "@/lib/abi";
import { QUOTE_ASSETS, quoteKind } from "@/lib/quotes";
import { formatQuote } from "@/lib/format";
import { preflightContract } from "@/lib/preflight";
import {
  getPublicClient,
  readCreatorFeeShares,
  readCreatorFees,
  readCreatorQuoteFees,
  readLaunchpadState,
  readOkbBalance,
  readTokenBalance,
  readTradeTape,
  type TokenRow,
  type TradeTapeItem,
} from "@/lib/rpc";
import { fetchLaunchSnapshot } from "@/lib/snapshotClient";
import { assertSelectedChain, personalSign, walletErrorMessage } from "@/lib/wallet";
import { CHAINS, explorerAddressUrl, viemChainFor } from "@/lib/chains";

type Tab = "created" | "holdings" | "fees" | "activity";


/** ERC-20 quote assets that can hold creator fees (everything except native OKB / WOKB). */

export function ProfileView({ rawAddress }: { rawAddress?: string }) {
  const wallet = useWalletSession();
  const target = rawAddress ?? wallet.account ?? "";
  const valid = Boolean(target && isAddress(target));
  const address = valid ? (target as Address) : null;
  const own = Boolean(address && wallet.account && wallet.account.toLowerCase() === address.toLowerCase());
  const [tab, setTab] = useState<Tab>("created");
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [holdings, setHoldings] = useState<{ token: TokenRow; balance: bigint }[]>([]);
  const [feeShares, setFeeShares] = useState<{ token: Address; creatorShare: bigint }[]>([]);
  const [claimable, setClaimable] = useState(0n);
  const [claimableQuotes, setClaimableQuotes] = useState<{ symbol: string; decimals: number; amount: bigint }[]>([]);
  const [tape, setTape] = useState<TradeTapeItem[]>([]);
  const [balance, setBalance] = useState(0n);
  const [deployed, setDeployed] = useState(false);
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<LocalProfile>(emptyProfile());
  const [owned, setOwned] = useState(false);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState("");
  const [claimNote, setClaimNote] = useState<ActionNote>(null);
  const [claimBusy, setClaimBusy] = useState(false);
  const claimLock = useRef(false);

  useEffect(() => {
    if (!address) return;
    const local = readLocalProfile(address);
    setProfile(local);
    if (local.signature && local.signedMessage) {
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
    (async () => {
      try {
        const [state, okb] = await Promise.all([
          fetchLaunchSnapshot(wallet.chainKey).catch(() => readLaunchpadState(wallet.chainKey)),
          readOkbBalance(wallet.chainKey, address),
        ]);
        if (cancelled) return;
        setDeployed(state.deployed);
        setReady(true);
        // Internal pre-launch verification tokens stay off profile pages, including when the
        // snapshot API is unavailable and the browser reads the launchpad directly.
        const publicTokens = visibleExploreTokens(state.tokens);
        setTokens(publicTokens);
        setBalance(okb);
        const held: { token: TokenRow; balance: bigint }[] = [];
        for (const token of publicTokens) {
          try {
            const bal = await readTokenBalance(wallet.chainKey, token.address, address);
            if (bal > 0n) held.push({ token, balance: bal });
          } catch {
            /* skip */
          }
        }
        if (!cancelled) setHoldings(held);
        const [shares, fees, trades] = await Promise.all([
          readCreatorFeeShares(wallet.chainKey, address).catch(() => []),
          readCreatorFees(wallet.chainKey, address).catch(() => 0n),
          readTradeTape(wallet.chainKey, publicTokens).catch(() => []),
        ]);
        if (cancelled) return;
        setFeeShares(shares);
        setClaimable(fees);
        setTape(visibleExploreTape(trades.filter((item) => item.trader.toLowerCase() === address.toLowerCase()), state.tokens));
      } catch {
        if (!cancelled) {
          setReady(true);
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
  const tokenByAddress = useMemo(() => {
    const map = new Map<string, TokenRow>();
    for (const token of tokens) map.set(token.address.toLowerCase(), token);
    return map;
  }, [tokens]);

  async function saveProfile() {
    if (!address || !own) return;
    try {
      const clean = sanitizeProfile(profile);
      writeLocalProfile(address, clean);
      setProfile(clean);
      setEditing(false);
      setStatus("Profile saved on this device.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Could not save profile.");
    }
  }

  async function signOwnership() {
    if (!address || !own || !wallet.provider) return setStatus("Connect this wallet to verify ownership.");
    try {
      const message = ownershipMessage(address);
      const signature = await personalSign(wallet.provider, address, message);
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
    if (!address || !contractsReady(wallet.chainKey) || !FEE_ROUTER_ADDRESS) {
      setClaimableQuotes([]);
      return;
    }
    const { rows } = await readCreatorQuoteFees(wallet.chainKey, address, blockNumber);
    setClaimableQuotes(rows.map((r) => ({ symbol: r.symbol, decimals: r.decimals, amount: r.amount })));
  }, [address, wallet.chainKey]);

  useEffect(() => {
    void refreshClaimableQuotes();
  }, [refreshClaimableQuotes]);

  function note(message: string, tone: "info" | "success" | "error" = "success") {
    setClaimNote({ tone, message });
  }

  async function collectAndClaim() {
    if (!own || !wallet.account || !wallet.walletClient || !wallet.provider) {
      wallet.openLogin(); note("Connect this wallet to collect and claim fees.", "error"); return;
    }
    if (!contractsReady(wallet.chainKey) || !LP_LOCKER_ADDRESS || !FEE_ROUTER_ADDRESS) {
      note("Fee claiming is not active on this network yet.", "error"); return;
    }
    if (claimLock.current) return;
    claimLock.current = true;
    setClaimBusy(true);
    note("Checking your fees…", "info");
    try {
      await assertSelectedChain(wallet.provider, wallet.chainKey);
      const client = getPublicClient(wallet.chainKey);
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
            await syncDividendPoolRewards({
              chainKey: wallet.chainKey,
              walletClient: wallet.walletClient,
              account: wallet.account,
              pool: div.pool,
            });
          } catch {
            continue;
          }
          continue;
        }
        try {
          await preflightContract(client, {
            account: wallet.account,
            address: LP_LOCKER_ADDRESS as Address,
            abi: lpLockerAbi,
            functionName: "collectFeesForToken",
            args: [token.address],
          });
        } catch {
          continue;
        }
        const gas = await bufferedContractGas(client, { account: wallet.account, address: LP_LOCKER_ADDRESS as Address, abi: lpLockerAbi, functionName: "collectFeesForToken", args: [token.address] });
        const hash = await wallet.walletClient.writeContract({
          account: wallet.account,
          chain: viemChainFor(wallet.chainKey),
          address: LP_LOCKER_ADDRESS as Address,
          abi: lpLockerAbi,
          functionName: "collectFeesForToken",
          args: [token.address],
          gas,
        });
        await waitForSuccessfulReceipt(client, hash, "Transaction");
      }
      let claimed = 0;
      let lastClaimBlock: bigint | undefined;
      const okbClaimable = (await client.readContract({
        address: FEE_ROUTER_ADDRESS as Address,
        abi: feeRouterAbi,
        functionName: "creatorFees",
        args: [wallet.account],
      })) as bigint;
      if (okbClaimable > 0n) {
        await preflightContract(client, {
          account: wallet.account,
          address: FEE_ROUTER_ADDRESS as Address,
          abi: feeRouterAbi,
          functionName: "claimCreatorFees",
        });
        const gas = await bufferedContractGas(client, { account: wallet.account, address: FEE_ROUTER_ADDRESS as Address, abi: feeRouterAbi, functionName: "claimCreatorFees" });
        const claimHash = await wallet.walletClient.writeContract({
          account: wallet.account,
          chain: viemChainFor(wallet.chainKey),
          address: FEE_ROUTER_ADDRESS as Address,
          abi: feeRouterAbi,
          functionName: "claimCreatorFees",
          gas,
        });
        const claimReceipt = await waitForSuccessfulReceipt(client, claimHash, "Claim");
        lastClaimBlock = claimReceipt.blockNumber;
        setClaimable(0n);
        claimed += 1;
      }
      // Tokens paired with an ERC-20 quote accrue creator fees in that quote token (batched in one multicall).
      const { rows: quoteRows, failed: quoteReadFailed } = await readCreatorQuoteFees(wallet.chainKey, wallet.account);
      for (const quote of quoteRows) {
        await preflightContract(client, {
          account: wallet.account,
          address: FEE_ROUTER_ADDRESS as Address,
          abi: feeRouterAbi,
          functionName: "claimCreatorFeesQuote",
          args: [quote.address],
        });
        const gas = await bufferedContractGas(client, { account: wallet.account, address: FEE_ROUTER_ADDRESS as Address, abi: feeRouterAbi, functionName: "claimCreatorFeesQuote", args: [quote.address] });
        const quoteClaimHash = await wallet.walletClient.writeContract({
          account: wallet.account,
          chain: viemChainFor(wallet.chainKey),
          address: FEE_ROUTER_ADDRESS as Address,
          abi: feeRouterAbi,
          functionName: "claimCreatorFeesQuote",
          args: [quote.address],
          gas,
        });
        const quoteReceipt = await waitForSuccessfulReceipt(client, quoteClaimHash, "Claim");
        lastClaimBlock = quoteReceipt.blockNumber;
        setClaimableQuotes((prev) => prev.filter((item) => item.symbol !== quote.symbol));
        claimed += 1;
      }
      note(
        quoteReadFailed
          ? claimed > 0
            ? "Creator fees claimed, but some quote-token fee balances could not be read. Try claiming again in a moment."
            : "Pool fees collected, but some quote-token fee balances could not be read. Try claiming again in a moment."
          : claimed > 0
            ? "Creator fees collected and claimed."
            : "Pool fees collected. No creator fees are claimable yet.",
      );
      try {
        await refreshClaimableQuotes(lastClaimBlock);
      } catch {
        /* best-effort post-claim UI refresh */
      }
      try {
        const okbAfter = (await client.readContract({
          address: FEE_ROUTER_ADDRESS as Address,
          abi: feeRouterAbi,
          functionName: "creatorFees",
          args: [wallet.account],
          ...(lastClaimBlock !== undefined ? { blockNumber: lastClaimBlock } : {}),
        })) as bigint;
        setClaimable(okbAfter);
      } catch {
        /* best-effort post-claim UI refresh */
      }
    } catch (err) {
      note(plainActionError(err, "Collecting and claiming fees failed. Try again."), "error");
    } finally {
      claimLock.current = false;
      setClaimBusy(false);
    }
  }

  const tabs: readonly { id: Tab; label: string; count?: number }[] = [
    { id: "created", label: "Tokens Created", count: ready ? created.length : undefined },
    { id: "holdings", label: "Holdings", count: ready ? holdings.length : undefined },
    { id: "fees", label: "Creator Fees", count: ready ? feeTokens.length : undefined },
    { id: "activity", label: "Activity", count: ready ? created.length + tape.length : undefined },
  ];

  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title="Profile" />
      <main className="mx-auto max-w-6xl px-3 py-5 sm:px-4">
        {status || wallet.status ? (
          <p
            className="mb-4 rounded-xl border border-white/[0.08] bg-[#0C1017] px-3.5 py-2.5 text-sm text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
            role="status"
          >
            {status || wallet.status}
          </p>
        ) : null}

        {!target ? (
          <section className="panel relative overflow-hidden rounded-2xl p-6">
            <span
              aria-hidden="true"
              className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#00E38A]/50 to-transparent"
            />
            <h1 className="font-display text-xl font-semibold text-white">Profile</h1>
            <p className="mt-2 max-w-md text-sm text-mute">
              Connect your wallet to view your launches, token holdings, creator fees, and trade activity, or open any wallet address directly.
            </p>
          </section>
        ) : !valid || !address ? (
          <section className="panel relative overflow-hidden rounded-2xl p-6">
            <span
              aria-hidden="true"
              className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent"
            />
            <h1 className="font-display text-xl font-semibold text-white">Invalid address</h1>
            <p className="mt-2 text-sm text-mute">
              This link does not point to a valid X Layer wallet address. Check the address and try again.
            </p>
            <Link
              href="/"
              className="mt-4 inline-flex rounded-xl bg-cta px-3.5 py-2 text-sm font-semibold text-cta-ink hover:bg-cta-hover"
            >
              Back to Explore
            </Link>
          </section>
        ) : (
          <>
            {/* Wallet Identity & Summary Stats */}
            <section className="panel relative overflow-hidden rounded-2xl p-4 sm:p-5">
              <span
                aria-hidden="true"
                className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#00E38A]/55 to-transparent"
              />
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                <div className="flex items-start gap-3.5">
                  <WalletAvatar address={address} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="font-display text-xl font-semibold tracking-tight text-white">
                        {profile.displayName || "Wallet profile"}
                      </h1>
                      {owned ? (
                        <span className="rounded-full border border-[#00E38A]/35 bg-[#00E38A]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#00E38A]">
                          Verified owner
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                      <span className="tabular rounded-lg border border-white/[0.08] bg-black/30 px-2 py-1 text-ink/90">
                        {pillAddr(address)}
                      </span>
                      <button
                        type="button"
                        className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-xs text-mute transition-colors hover:border-white/20 hover:text-ink"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(address);
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1800);
                          } catch {
                            setCopied(false);
                          }
                        }}
                      >
                        {copied ? "Copied" : "Copy address"}
                      </button>
                      <a
                        className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-xs text-cobalt transition-colors hover:border-cobalt/40"
                        href={explorerAddressUrl(wallet.chainKey, address)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        OKX Explorer ↗
                      </a>
                    </div>

                    {profile.bio ? (
                      <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-mute">{profile.bio}</p>
                    ) : null}

                    {profile.xHandle || profile.telegram ? (
                      <div className="mt-2 flex flex-wrap gap-2 text-xs text-mute">
                        {profile.xHandle ? (
                          <span className="rounded-md border border-white/[0.07] bg-white/[0.02] px-2 py-0.5">
                            X: {profile.xHandle}
                          </span>
                        ) : null}
                        {profile.telegram ? (
                          <span className="rounded-md border border-white/[0.07] bg-white/[0.02] px-2 py-0.5">
                            Telegram: {profile.telegram}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>

                {own ? (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      className="rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-white/25"
                      onClick={() => setEditing((v) => !v)}
                    >
                      {editing ? "Close editor" : "Edit profile"}
                    </button>
                    {!owned ? (
                      <button
                        type="button"
                        className="rounded-xl border border-[#00E38A]/35 bg-[#00E38A]/10 px-3 py-1.5 text-xs font-medium text-[#00E38A] transition-colors hover:bg-[#00E38A]/20"
                        onClick={signOwnership}
                      >
                        Verify ownership
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Clean Stat Tiles */}
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <ProfileStat label="OKB Balance" value={`${formatOkb(balance)} OKB`} />
                <ProfileStat label="Tokens Created" value={ready ? String(created.length) : "—"} />
                <ProfileStat label="Tokens Held" value={ready ? String(holdings.length) : "—"} />
                <ProfileStat
                  label="Claimable Fees"
                  value={`${formatOkb(claimable)} OKB`}
                  accent={claimable > 0n}
                />
              </div>

              {/* Inline Profile Editor */}
              {own && editing ? (
                <div className="mt-4 grid gap-3 rounded-xl border border-white/[0.08] bg-black/25 p-4 sm:grid-cols-2">
                  <label className="text-xs text-mute">
                    Display name
                    <input
                      className="mt-1 w-full rounded-xl border border-white/[0.08] px-3 py-2 text-sm text-ink"
                      value={profile.displayName}
                      placeholder="Your name or handle"
                      onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
                    />
                  </label>
                  <label className="text-xs text-mute">
                    X handle
                    <input
                      className="mt-1 w-full rounded-xl border border-white/[0.08] px-3 py-2 text-sm text-ink"
                      value={profile.xHandle}
                      placeholder="@handle"
                      onChange={(e) => setProfile({ ...profile, xHandle: e.target.value })}
                    />
                  </label>
                  <label className="text-xs text-mute sm:col-span-2">
                    Bio
                    <textarea
                      className="mt-1 w-full rounded-xl border border-white/[0.08] px-3 py-2 text-sm text-ink"
                      rows={2}
                      placeholder="Short bio saved locally on this device"
                      value={profile.bio}
                      onChange={(e) => setProfile({ ...profile, bio: e.target.value })}
                    />
                  </label>
                  <label className="text-xs text-mute">
                    Telegram
                    <input
                      className="mt-1 w-full rounded-xl border border-white/[0.08] px-3 py-2 text-sm text-ink"
                      value={profile.telegram}
                      placeholder="@username"
                      onChange={(e) => setProfile({ ...profile, telegram: e.target.value })}
                    />
                  </label>
                  <div className="flex items-end gap-2">
                    <button
                      type="button"
                      className="rounded-xl bg-cta px-4 py-2 text-sm font-semibold text-cta-ink hover:bg-cta-hover"
                      onClick={saveProfile}
                    >
                      Save profile
                    </button>
                    <button
                      type="button"
                      className="rounded-xl border border-white/[0.08] px-3 py-2 text-sm text-mute hover:text-ink"
                      onClick={() => setEditing(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Section Tabs */}
            <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Profile sections">
              {tabs.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${
                      active
                        ? "bg-cta text-cta-ink hover:bg-cta-hover"
                        : "border border-white/[0.08] bg-[#0C1017] text-mute hover:border-white/20 hover:text-ink"
                    }`}
                    onClick={() => setTab(item.id)}
                  >
                    <span>{item.label}</span>
                    {item.count !== undefined ? (
                      <span
                        className={`tabular rounded-md px-1.5 py-0.5 text-[11px] ${
                          active ? "bg-black/15 text-cta-ink" : "bg-white/[0.05] text-mute"
                        }`}
                      >
                        {item.count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {/* Active Tab Content */}
            <section className="panel mt-3 rounded-2xl p-4 sm:p-5">
              {tab === "created" ? (
                created.length === 0 ? (
                  <Empty
                    title={!ready ? "Loading tokens…" : "No tokens launched yet"}
                    text={
                      !ready
                        ? "Fetching tokens created by this wallet."
                        : "This wallet hasn't launched any tokens on OKPad yet."
                    }
                    cta={own ? { href: "/", label: "Launch a token" } : undefined}
                  />
                ) : (
                  <ul className="grid gap-3 sm:grid-cols-2">
                    {created.map((token) => {
                      const meta = parseMetadata(token.metadataURI);
                      return (
                        <li
                          key={token.address}
                          className="rounded-xl border border-white/[0.07] bg-[#101620]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <Link href={`/token/${token.address}`} className="flex min-w-0 items-center gap-3 group">
                              <TokenAvatar symbol={token.symbol} address={token.address} image={meta.image} size={40} />
                              <div className="min-w-0">
                                <div className="truncate font-display text-sm font-semibold text-white group-hover:text-[#00E38A]">
                                  {token.name}
                                </div>
                                <div className="text-xs text-mute">{token.symbol}</div>
                              </div>
                            </Link>
                            <Link
                              href={`/token/${token.address}`}
                              className="shrink-0 rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
                            >
                              Trade
                            </Link>
                          </div>
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-xs">
                            <span className="tabular text-mute">
                              Market cap{" "}
                              <span className="font-medium text-ink">
                                {token.marketCapUsd > 0 ? formatUsdCompact(token.marketCapUsd) : `${formatOkb(token.marketCap)} OKB`}
                              </span>
                            </span>
                            <span className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[11px] text-mute">
                              1% Pool
                            </span>
                          </div>
                          <div className="mt-2.5">
                            <HolderDividendsPanel token={token} compact onStatus={setStatus} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )
              ) : null}

              {tab === "holdings" ? (
                holdings.length === 0 ? (
                  <Empty
                    title={!ready ? "Loading holdings…" : "No token balances found"}
                    text={
                      !ready
                        ? "Checking this wallet's balances across OKPad tokens."
                        : "This wallet doesn't currently hold any OKPad tokens."
                    }
                    cta={{ href: "/", label: "Explore tokens" }}
                  />
                ) : (
                  <ul className="grid gap-3 sm:grid-cols-2">
                    {holdings.map((row) => {
                      const meta = parseMetadata(row.token.metadataURI);
                      return (
                        <li
                          key={row.token.address}
                          className="rounded-xl border border-white/[0.07] bg-[#101620]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <Link href={`/token/${row.token.address}`} className="flex min-w-0 items-center gap-3 group">
                              <TokenAvatar
                                symbol={row.token.symbol}
                                address={row.token.address}
                                image={meta.image}
                                size={38}
                              />
                              <div className="min-w-0">
                                <div className="truncate font-display text-sm font-semibold text-white group-hover:text-[#00E38A]">
                                  {row.token.name}
                                </div>
                                <div className="tabular text-xs text-mute">
                                  {formatTokens(row.balance)} {row.token.symbol}
                                </div>
                              </div>
                            </Link>
                            <Link
                              href={`/token/${row.token.address}`}
                              className="shrink-0 rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
                            >
                              Trade
                            </Link>
                          </div>
                          <div className="mt-2.5">
                            <HolderDividendsPanel token={row.token} compact onStatus={setStatus} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )
              ) : null}

              {tab === "fees" ? (
                <div className="space-y-4">
                  <div className="flex flex-col justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/25 p-4 sm:flex-row sm:items-center">
                    <div>
                      <div className="text-xs uppercase tracking-[0.14em] text-mute">Claimable creator fees</div>
                      <div className="tabular mt-1 text-2xl font-semibold text-white">{formatOkb(claimable)} OKB</div>
                      <p className="mt-1 text-xs text-mute">
                        Creators earn 70% of collected trading fees in OKB.
                      </p>
                      {claimableQuotes.length > 0 ? (
                        <div className="mt-2 text-sm tabular text-white" data-testid="claimable-quote-fees">
                          {claimableQuotes.map((row) => (
                            <div key={row.symbol}>
                              {formatQuote(row.amount, row.decimals)} {row.symbol}
                            </div>
                          ))}
                          <p className="mt-1 text-xs text-mute">Fees from tokens paired with an ERC-20 quote, paid in that quote.</p>
                        </div>
                      ) : null}
                    </div>
                    {own ? (
                      <button
                        type="button"
                        className="shrink-0 rounded-xl bg-cta px-4 py-2.5 text-sm font-semibold text-cta-ink hover:bg-cta-hover"
                        onClick={() => void collectAndClaim()}
                        disabled={claimBusy}
                        aria-busy={claimBusy}
                        data-testid="profile-claim"
                      >
                        {claimBusy ? "Collecting & claiming…" : "Collect & Claim"}
                      </button>
                    ) : null}
                  </div>
                  <ActionFeedback note={claimNote} testId="profile-claim-feedback" />

                  {feeTokens.length === 0 ? (
                    <Empty
                      title={!ready ? "Loading fee shares…" : "No fee-earning tokens yet"}
                      text={
                        !ready
                          ? "Checking tokens configured to pay fees to this wallet."
                          : "This wallet isn't set as the fee recipient for any OKPad tokens yet."
                      }
                    />
                  ) : (
                    <ul className="grid gap-2.5 sm:grid-cols-2">
                      {feeTokens.map((token) => {
                        const meta = parseMetadata(token.metadataURI);
                        const share =
                          feeShares.find((row) => row.token.toLowerCase() === token.address.toLowerCase())?.creatorShare ??
                          0n;
                        return (
                          <li
                            key={token.address}
                            className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#101620]/90 p-3.5"
                          >
                            <Link href={`/token/${token.address}`} className="flex min-w-0 items-center gap-3 group">
                              <TokenAvatar symbol={token.symbol} address={token.address} image={meta.image} size={36} />
                              <div className="min-w-0">
                                <div className="truncate font-display text-sm font-medium text-white group-hover:text-[#00E38A]">
                                  {token.name}
                                </div>
                                <div className="text-xs text-mute">{token.symbol}</div>
                              </div>
                            </Link>
                            <div className="text-right">
                              {quoteKind(token.quote) !== "okb" && share === 0n ? (
                                <>
                                  <div className="tabular text-sm font-semibold text-[#00E38A]">
                                    {token.quoteSymbol || "Quote"} fees
                                  </div>
                                  <div className="text-[11px] text-mute">Accrued in {token.quoteSymbol || "quote asset"}</div>
                                </>
                              ) : (
                                <>
                                  <div className="tabular text-sm font-semibold text-[#00E38A]">{formatOkb(share)} OKB</div>
                                  <div className="text-[11px] text-mute">Accrued share</div>
                                </>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}

              {tab === "activity" ? (
                created.length === 0 && tape.length === 0 ? (
                  <Empty
                    title={!ready ? "Loading activity…" : "No recent activity"}
                    text={
                      !ready
                        ? "Fetching recent launches and trades for this wallet."
                        : "No recent launches, buys, or sells found for this wallet."
                    }
                  />
                ) : (
                  <ul className="divide-y divide-white/[0.06]">
                    {created.map((token) => {
                      const meta = parseMetadata(token.metadataURI);
                      return (
                        <li
                          key={`launch-${token.address}`}
                          className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="inline-flex w-16 shrink-0 justify-center rounded-md border border-cobalt/30 bg-cobalt/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-cobalt">
                              Launch
                            </span>
                            <TokenAvatar symbol={token.symbol} address={token.address} image={meta.image} size={28} />
                            <Link
                              href={`/token/${token.address}`}
                              className="truncate text-sm font-medium text-white hover:text-[#00E38A]"
                            >
                              {token.name} <span className="text-mute">{token.symbol}</span>
                            </Link>
                          </div>
                          <Link
                            href={`/token/${token.address}`}
                            className="text-xs font-medium text-cobalt hover:underline"
                          >
                            View token ↗
                          </Link>
                        </li>
                      );
                    })}
                    {tape.map((item) => {
                      const token = tokenByAddress.get(item.token.toLowerCase());
                      const meta = token ? parseMetadata(token.metadataURI) : null;
                      const isBuy = item.kind === "buy";
                      return (
                        <li
                          key={`${item.txHash}-${item.kind}`}
                          className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              className={`inline-flex w-16 shrink-0 justify-center rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                                isBuy
                                  ? "border-[#00E38A]/35 bg-[#00E38A]/10 text-[#00E38A]"
                                  : "border-sell/35 bg-sell/10 text-sell"
                              }`}
                            >
                              {isBuy ? "Buy" : "Sell"}
                            </span>
                            {token ? (
                              <>
                                <TokenAvatar
                                  symbol={token.symbol}
                                  address={token.address}
                                  image={meta?.image}
                                  size={28}
                                />
                                <Link
                                  href={`/token/${token.address}`}
                                  className="truncate text-sm font-medium text-white hover:text-[#00E38A]"
                                >
                                  {token.name} <span className="text-mute">{token.symbol}</span>
                                </Link>
                              </>
                            ) : (
                              <span className="text-sm text-mute">{pillAddr(item.token)}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <span className={`tabular text-sm font-medium ${isBuy ? "text-[#00E38A]" : "text-sell"}`}>
                              {formatOkb(item.okb)} OKB
                            </span>
                            <a
                              href={`${CHAINS[wallet.chainKey].explorer}/tx/${item.txHash}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-mute hover:text-cobalt"
                            >
                              Tx ↗
                            </a>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )
              ) : null}
            </section>
            {ready && !deployed ? (
              <p className="mt-3 text-xs text-mute">Network data is syncing. Counters will update automatically.</p>
            ) : null}
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

function WalletAvatar({ address }: { address: string }) {
  const hue = Number.parseInt(address.slice(2, 8), 16) % 360;
  const hue2 = (hue + 46) % 360;
  const initials = address.slice(2, 4).toUpperCase();
  return (
    <div
      className="relative shrink-0 rounded-2xl p-[1.5px]"
      style={{
        width: 52,
        height: 52,
        background: `linear-gradient(140deg, hsl(${hue} 88% 62%), hsl(${hue2} 85% 56%))`,
        boxShadow: `0 4px 16px hsla(${hue} 85% 50% / 0.2)`,
      }}
      aria-hidden="true"
    >
      <div
        className="flex h-full w-full items-center justify-center rounded-[14px] font-mono text-sm font-bold tracking-wider text-white"
        style={{
          background: `radial-gradient(120% 120% at 20% 0%, hsl(${hue} 44% 20%) 0%, #090d14 100%)`,
        }}
      >
        {initials}
      </div>
    </div>
  );
}

function ProfileStat({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-[#101620]/85 px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <div className="text-[11px] uppercase tracking-[0.12em] text-mute">{label}</div>
      <div className={`tabular mt-1 text-base font-semibold ${accent ? "text-[#00E38A]" : "text-white"}`}>
        {value}
      </div>
    </div>
  );
}

function Empty({
  title,
  text,
  cta,
}: {
  title: string;
  text: string;
  cta?: { href: string; label: string };
}) {
  return (
    <div className="rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-8 text-center">
      <div className="font-display text-sm font-semibold text-white">{title}</div>
      <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-mute">{text}</p>
      {cta ? (
        <Link
          href={cta.href}
          className="mt-3.5 inline-flex rounded-xl bg-cta px-3.5 py-2 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
        >
          {cta.label}
        </Link>
      ) : null}
    </div>
  );
}

