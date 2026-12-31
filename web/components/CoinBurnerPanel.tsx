"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import { ActionFeedback, type ActionNote } from "@/components/ActionFeedback";
import { useWalletSession } from "@/components/WalletSession";
import { burnRefusal, COIN_BURNER_FACTORY, coinBurnerFactoryAbi, readBurnerState, type BurnerState } from "@/lib/coinBurner";
import { viemChainFor } from "@/lib/chains";
import { plainActionError } from "@/lib/formErrors";
import { formatTokens } from "@/lib/format";
import { getPublicClient, type TokenRow } from "@/lib/rpc";
import { guarded } from "@/lib/txGuard";
import { assertSelectedChain } from "@/lib/wallet";
import { waitForSuccessfulReceipt } from "@/lib/receipts";

function amount(value: bigint, decimals: number): string {
  const n = Number(formatUnits(value, decimals));
  if (n === 0) return "0";
  return n < 0.0001 ? "<0.0001" : n.toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 6 : 4 });
}

/** On the page of a coin whose creator fees buy and burn it: what was burned, what waits, and a button anyone can press. */
export function CoinBurnerPanel({ token }: { token: TokenRow }) {
  const wallet = useWalletSession();
  const { chainKey } = wallet;
  const [state, setState] = useState<BurnerState | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<ActionNote>(null);
  const lock = useRef(false);
  const coin = token.address as Address;
  const quote = token.quote as Address;

  const refresh = useCallback(() => readBurnerState(getPublicClient(chainKey) as never, coin, quote), [chainKey, coin, quote]);
  useEffect(() => {
    let cancelled = false;
    const read = () => void refresh().then((next) => !cancelled && setState(next)).catch(() => undefined);
    read();
    const timer = setInterval(() => document.visibilityState === "visible" && read(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [refresh]);

  if (!state) return null;

  async function burnNow() {
    if (!wallet.walletClient || !wallet.account || !wallet.provider) return wallet.openLogin();
    if (lock.current || !COIN_BURNER_FACTORY) return;
    lock.current = true;
    setBusy(true);
    setNote({ tone: "info", message: "Checking the burn…" });
    try {
      await assertSelectedChain(wallet.provider, chainKey);
      const client = getPublicClient(chainKey);
      const request = { account: wallet.account, address: COIN_BURNER_FACTORY, abi: coinBurnerFactoryAbi, functionName: "burn" as const, args: [coin] as const };
      await client.simulateContract(request);
      const gas = ((await client.estimateContractGas(request)) * 14n) / 10n;
      const message = "Confirm the burn in your wallet.";
      const hash = await guarded({ walletClient: wallet.walletClient, account: wallet.account, onConfirm: (detail) => setNote({ tone: "info", message, detail }) }, { kind: "burn-coin", coin })
        .writeContract({ ...request, chain: viemChainFor(chainKey), gas });
      setNote({ tone: "info", message: "Sent. Waiting for X Layer to confirm it…" });
      await waitForSuccessfulReceipt(client, hash, "Burn");
      await refresh().then(setState, () => undefined);
      setNote({ tone: "success", message: "Done. The fees bought " + token.symbol + " and burned it." });
    } catch (error) {
      const refusal = burnRefusal(error);
      setNote(refusal ? { tone: "info", message: refusal } : { tone: "error", message: plainActionError(error, "The burn failed. Try again.") });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const symbol = token.quoteSymbol ?? "OKB";
  return (
    <section aria-labelledby="coin-burner-heading" className="border-t border-line pt-4">
      <h3 id="coin-burner-heading" className="font-display text-sm font-semibold text-ink">Buys back and burns</h3>
      <p className="mt-1 text-sm leading-relaxed text-mute">The creator&apos;s trading fees buy {token.symbol} and burn it. Nobody can take them out.</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        <div className="min-w-0">
          <dt className="text-xs text-mute">Burned so far</dt>
          <dd className="tabular mt-0.5 break-words text-sm font-medium text-ink">{formatTokens(state.burned)} {token.symbol}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-mute">Waiting to burn</dt>
          <dd className="tabular mt-0.5 break-words text-sm font-medium text-ink">{amount(state.pending, token.quoteDecimals ?? 18)} {symbol}</dd>
        </div>
      </dl>
      <button type="button" className="mt-3 min-h-11 rounded-lg border border-line px-4 text-sm font-medium text-ink transition-colors hover:bg-white/[0.06] disabled:opacity-70" disabled={busy} onClick={() => void burnNow()}>
        {busy ? "Working…" : "Burn now"}
      </button>
      <p className="mt-2 text-xs text-mute">Anyone can press it. You only pay the network fee.</p>
      <ActionFeedback note={note} />
    </section>
  );
}
