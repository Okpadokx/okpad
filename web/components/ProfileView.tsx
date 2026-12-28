"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { isAddress, recoverMessageAddress, type Address } from "viem";
import { HolderDividendsPanel } from "@/components/HolderDividendsPanel";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { useWalletSession } from "@/components/WalletSession";
import { FEE_ROUTER_ADDRESS, LP_LOCKER_ADDRESS, contractsReady } from "@/lib/config";
import { formatOkb, formatTokens, pillAddr } from "@/lib/format";
import {
  emptyProfile,
  ownershipMessage,
  readLocalProfile,
  sanitizeProfile,
  writeLocalProfile,
  type LocalProfile,
} from "@/lib/profile";
import { feeRouterAbi, lpLockerAbi } from "@/lib/abi";
import { preflightContract } from "@/lib/preflight";
import {
  getPublicClient,
  readCreatorFeeShares,
  readCreatorFees,
  readLaunchpadState,
  readOkbBalance,
  readTokenBalance,
  readTradeTape,
  type TokenRow,
  type TradeTapeItem,
} from "@/lib/rpc";
import { fetchLaunchSnapshot } from "@/lib/snapshotClient";
import { assertSelectedChain, personalSign, walletErrorMessage } from "@/lib/wallet";
import { explorerAddressUrl, viemChainFor } from "@/lib/chains";

type Tab = "created" | "holdings" | "fees" | "activity";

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
  const [tape, setTape] = useState<TradeTapeItem[]>([]);
  const [balance, setBalance] = useState(0n);
  const [deployed, setDeployed] = useState(false);
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<LocalProfile>(emptyProfile());
  const [owned, setOwned] = useState(false);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState("");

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
        setTokens(state.tokens);
        setBalance(okb);
        const held = [];
        for (const token of state.tokens) {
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
          readTradeTape(wallet.chainKey, state.tokens).catch(() => []),
        ]);
        if (cancelled) return;
        setFeeShares(shares);
        setClaimable(fees);
        setTape(trades.filter((item) => item.trader.toLowerCase() === address.toLowerCase()));
      } catch {
        if (!cancelled) {
          setReady(true);
          setStatus("Could not read this profile from the current network.");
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

  async function saveProfile() {
    if (!address || !own) return;
    try {
      const clean = sanitizeProfile(profile);
      writeLocalProfile(address, clean);
      setProfile(clean);
      setStatus("Profile saved on this device.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Could not save profile.");
    }
  }

  async function signOwnership() {
    if (!address || !own || !wallet.provider) return setStatus("Connect this wallet to sign profile ownership.");
    try {
      const message = ownershipMessage(address);
      const signature = await personalSign(wallet.provider, address, message);
      const recovered = await recoverMessageAddress({ message, signature: signature as `0x${string}` });
      if (recovered.toLowerCase() !== address.toLowerCase()) throw new Error("Signature does not match this address.");
      const next = writeLocalProfile(address, { ...profile, signature, signedMessage: message });
      setProfile(next);
      setOwned(true);
      setStatus("Profile ownership signed.");
    } catch (err) {
      setStatus(walletErrorMessage(err, "Could not sign profile ownership."));
    }
  }

  async function collectAndClaim() {
    if (!own || !wallet.account || !wallet.walletClient || !wallet.provider) return setStatus("Connect this wallet to collect and claim.");
    if (!contractsReady(wallet.chainKey) || !LP_LOCKER_ADDRESS || !FEE_ROUTER_ADDRESS) return setStatus("Awaiting deployment.");
    try {
      await assertSelectedChain(wallet.provider, wallet.chainKey);
      const client = getPublicClient(wallet.chainKey);
      for (const token of feeTokens) {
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
        const hash = await wallet.walletClient.writeContract({
          account: wallet.account,
          chain: viemChainFor(wallet.chainKey),
          address: LP_LOCKER_ADDRESS as Address,
          abi: lpLockerAbi,
          functionName: "collectFeesForToken",
          args: [token.address],
        });
        await client.waitForTransactionReceipt({ hash });
      }
      await preflightContract(client, {
        account: wallet.account,
        address: FEE_ROUTER_ADDRESS as Address,
        abi: feeRouterAbi,
        functionName: "claimCreatorFees",
      });
      const claimHash = await wallet.walletClient.writeContract({
        account: wallet.account,
        chain: viemChainFor(wallet.chainKey),
        address: FEE_ROUTER_ADDRESS as Address,
        abi: feeRouterAbi,
        functionName: "claimCreatorFees",
      });
      await client.waitForTransactionReceipt({ hash: claimHash });
      setStatus("Creator fees collected and claimed.");
    } catch (err) {
      setStatus(walletErrorMessage(err, "Collect and claim failed"));
    }
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader title="Profile" />
      <main className="mx-auto max-w-6xl px-3 py-4 sm:px-4">
        {status || wallet.status ? (
          <p className="mb-3 rounded border border-line bg-card px-3 py-2 text-sm" role="status">
            {status || wallet.status}
          </p>
        ) : null}
        {!target ? (
          <section className="panel rounded-2xl p-4">
            <h1 className="font-display text-lg font-semibold">Profile</h1>
            <p className="mt-2 text-sm text-mute">Connect a wallet to open your profile, or paste an address in the URL.</p>
          </section>
        ) : !valid || !address ? (
          <section className="panel rounded-2xl p-4">
            <h1 className="font-display text-lg font-semibold">Invalid address</h1>
            <p className="mt-2 text-sm text-mute">This profile URL is not a valid EVM address.</p>
          </section>
        ) : (
          <>
            <section className="panel rounded-2xl p-4">
              <div className="flex items-start gap-3">
                <Avatar address={address} />
                <div className="min-w-0">
                  <h1 className="font-display text-lg font-semibold">{profile.displayName || "Wallet profile"}</h1>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                    <span className="tabular">{pillAddr(address)}</span>
                    <button
                      className="rounded border border-line px-2 py-0.5 text-xs"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(address);
                          setCopied(true);
                        } catch {
                          setCopied(false);
                        }
                      }}
                    >
                      {copied ? "Copied" : "Copy"}
                    </button>
                    <a className="text-xs text-cobalt" href={explorerAddressUrl(wallet.chainKey, address)} target="_blank" rel="noopener noreferrer">
                      OKX Explorer
                    </a>
                  </div>
                  <div className="mt-2 text-sm tabular">{formatOkb(balance)} OKB</div>
                  {owned ? <div className="mt-1 text-xs text-emerald">Ownership signed</div> : null}
                  {profile.bio ? <p className="mt-2 text-sm text-mute">{profile.bio}</p> : null}
                </div>
              </div>
              {own ? (
                <div className="mt-4 grid gap-2">
                  <label className="text-sm text-mute">
                    Display name
                    <input className="mt-1 w-full rounded border border-line px-3 py-2 text-ink" value={profile.displayName} onChange={(e) => setProfile({ ...profile, displayName: e.target.value })} />
                  </label>
                  <label className="text-sm text-mute">
                    Bio
                    <textarea className="mt-1 w-full rounded border border-line px-3 py-2 text-ink" rows={3} value={profile.bio} onChange={(e) => setProfile({ ...profile, bio: e.target.value })} />
                  </label>
                  <label className="text-sm text-mute">
                    X handle
                    <input className="mt-1 w-full rounded border border-line px-3 py-2 text-ink" value={profile.xHandle} onChange={(e) => setProfile({ ...profile, xHandle: e.target.value })} />
                  </label>
                  <label className="text-sm text-mute">
                    Telegram
                    <input className="mt-1 w-full rounded border border-line px-3 py-2 text-ink" value={profile.telegram} onChange={(e) => setProfile({ ...profile, telegram: e.target.value })} />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button className="rounded-lg bg-cta hover:bg-cta-hover px-3 py-2 text-sm font-semibold text-cta-ink" onClick={saveProfile}>
                      Save profile
                    </button>
                    <button className="rounded border border-line px-3 py-2 text-sm" onClick={signOwnership}>
                      Sign ownership
                    </button>
                  </div>
                </div>
              ) : null}
            </section>

            <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Profile sections">
              {(
                [
                  ["created", "Tokens Created"],
                  ["holdings", "Holdings"],
                  ["fees", "Creator Fees"],
                  ["activity", "Activity"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={tab === id}
                  className={`rounded-lg px-3 py-1.5 text-sm ${tab === id ? "bg-cta hover:bg-cta-hover text-cta-ink" : "border border-line text-mute"}`}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            <section className="panel mt-3 rounded-2xl p-3">
              {tab === "created" ? (
                created.length === 0 ? (
                  <Empty text={!ready ? "Reading live markets." : deployed ? "This address has not launched a token on the current deployment." : "Awaiting deployment. Token count is 0."} />
                ) : (
                  <ul className="grid gap-2">
                    {created.map((token) => (
                      <li key={token.address} className="rounded border border-line bg-raised p-3">
                        <div className="font-medium">
                          {token.name} <span className="text-mute">{token.symbol}</span>
                        </div>
                        <div className="mt-1 text-sm tabular text-mute">Market cap {formatOkb(token.marketCap)} OKB</div>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <span className="rounded border border-line px-2 py-0.5 text-[11px] text-mute">Uniswap V3 1%</span>
                          <Link href={`/token/${token.address}`} className="text-sm text-cobalt">
                            Open token
                          </Link>
                        </div>
                        <div className="mt-2">
                          <HolderDividendsPanel token={token} compact onStatus={setStatus} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
              {tab === "holdings" ? (
                holdings.length === 0 ? (
                  <Empty text={!ready ? "Reading live markets." : deployed ? "This address holds no OKPad token balances in the current read." : "Awaiting deployment. Token count is 0."} />
                ) : (
                  <ul className="grid gap-2">
                    {holdings.map((row) => (
                      <li key={row.token.address} className="rounded border border-line bg-raised p-3 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <Link href={`/token/${row.token.address}`} className="text-cobalt">
                            {row.token.name} ({row.token.symbol})
                          </Link>
                          <span className="tabular">{formatTokens(row.balance)}</span>
                        </div>
                        <div className="mt-2">
                          <HolderDividendsPanel token={row.token} compact onStatus={setStatus} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
              {tab === "fees" ? (
                <div>
                  <div className="text-sm text-mute">Claimable 70% creator fees</div>
                  <div className="tabular text-xl font-semibold">{formatOkb(claimable)} OKB</div>
                  {own ? (
                    <button className="mt-2 rounded bg-ink px-3 py-2 text-sm text-paper" onClick={collectAndClaim}>
                      Collect & Claim
                    </button>
                  ) : null}
                  <ul className="mt-3 grid gap-2">
                    {feeTokens.length === 0 ? (
                      <Empty text={!ready ? "Reading live markets." : deployed ? "This address is not a fee recipient on the current deployment." : "Awaiting deployment. Token count is 0."} />
                    ) : (
                      feeTokens.map((token) => {
                        const share = feeShares.find((row) => row.token.toLowerCase() === token.address.toLowerCase())?.creatorShare ?? 0n;
                        return (
                          <li key={token.address} className="rounded border border-line bg-raised p-3 text-sm">
                            <Link href={`/token/${token.address}`} className="text-cobalt">
                              {token.name} ({token.symbol})
                            </Link>
                            <div className="mt-1 tabular text-mute">Accrued 70% share {formatOkb(share)} OKB</div>
                          </li>
                        );
                      })
                    )}
                  </ul>
                </div>
              ) : null}
              {tab === "activity" ? (
                <div className="grid gap-2 text-sm">
                  {created.map((token) => (
                    <div key={`launch-${token.address}`} className="rounded border border-line bg-raised p-3">
                      Launched {token.name} ({token.symbol})
                    </div>
                  ))}
                  {tape.map((item) => (
                    <div key={`${item.txHash}-${item.kind}`} className="rounded border border-line bg-raised p-3 tabular">
                      {item.kind === "buy" ? "Buy" : "Sell"} {formatOkb(item.okb)} OKB
                    </div>
                  ))}
                  {created.length === 0 && tape.length === 0 ? (
                    <Empty text={!ready ? "Reading live markets." : deployed ? "No launches, buys, or sells for this address in the current read window." : "Awaiting deployment. Token count is 0."} />
                  ) : null}
                </div>
              ) : null}
            </section>
            {ready && !deployed ? <p className="mt-3 text-xs text-mute">Awaiting deployment. Counters stay at 0.</p> : null}
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

function Avatar({ address }: { address: string }) {
  const hue = Number.parseInt(address.slice(2, 8), 16) % 360;
  return (
    <div
      className="flex h-12 w-12 shrink-0 items-center justify-center rounded border border-line text-xs font-semibold tabular"
      style={{ background: `hsl(${hue} 28% 18%)` }}
    >
      {address.slice(2, 4).toUpperCase()}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-mute">{text}</p>;
}
