"use client";

import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import {
  WalletSessionContext,
  type WalletBridgeProps,
  type WalletSessionCore,
  type WalletSessionValue,
} from "@/components/WalletSession";
import { DEFAULT_CHAIN } from "@/lib/chains";
import { PRIVY_APP_ID } from "@/lib/config";
import { setGuardSession } from "@/lib/guardSession";
import { INJECTED_LOGIN_TIMEOUT_MESSAGE, watchSelectedInjectedWallet } from "@/lib/wallet";
import { hasSavedSignIn } from "@/lib/walletRestore";

const USES_PRIVY = PRIVY_APP_ID.length > 0;
const LOAD_FAILED = "The wallet sign-in didn't load. Check your connection, turn off any ad blocker for this site, then try again.";
const LOGIN_WAIT_MS = 15_000;
const nothing = () => {};

const loadBridge = (): Promise<{ default: ComponentType<WalletBridgeProps> }> =>
  USES_PRIVY ? import("@/components/PrivyBridge") : import("@/components/InjectedWalletSession");

/** Nobody is connected and the wallet code may not be loaded yet. */
const SIGNED_OUT: WalletSessionCore = {
  chainKey: DEFAULT_CHAIN,
  setChainKey: nothing,
  account: null,
  provider: null,
  walletClient: null,
  balance: 0n,
  detected: [],
  status: "",
  connectError: "",
  walletChainId: null,
  authMode: USES_PRIVY ? "privy" : "injected",
  walletKind: null,
  setStatus: nothing,
  clearConnectError: nothing,
  connectModalOpen: false,
  setConnectModalOpen: nothing,
  connect: async () => {},
  openLogin: nothing,
  connectAnother: nothing,
  exportEmbeddedWallet: null,
  disconnect: nothing,
  switchChain: async () => {},
  switchMainnet: async () => {},
  refreshBalance: async () => {},
};

/**
 * Gives the whole site one wallet session without making every visitor download the wallet code.
 * It loads when someone presses Connect, points at it, or was signed in on their last visit. The page
 * sits beside it, not inside it, so nothing on the page restarts when it arrives.
 */
export function WalletSessionHost({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<WalletSessionCore | null>(null);
  const [wanted, setWanted] = useState(false);
  const [Bridge, setBridge] = useState<ComponentType<WalletBridgeProps> | null>(null);
  const [loginWanted, setLoginWanted] = useState(false);
  const [loadError, setLoadError] = useState("");
  const stopWatchingWallet = useRef<(() => void) | null>(null);

  const warmUp = useCallback(() => setWanted(true), []);
  const loadFailed = useCallback(() => {
    setBridge(null);
    setSession(null);
    setWanted(false);
    setLoginWanted((was) => {
      if (was) setLoadError(LOAD_FAILED);
      return false;
    });
  }, []);

  useEffect(() => {
    if (!USES_PRIVY || hasSavedSignIn(window.location.search + "&" + document.cookie)) setWanted(true);
  }, []);

  useEffect(() => {
    if (!wanted || Bridge) return;
    let cancelled = false;
    loadBridge()
      .then((module) => {
        if (!cancelled) setBridge(() => module.default);
      })
      .catch(() => {
        if (!cancelled) loadFailed();
      });
    return () => {
      cancelled = true;
    };
  }, [wanted, Bridge, loadFailed]);

  // A blocked or offline sign-in service never answers, so the button must not wait for it forever.
  useEffect(() => {
    if (!loginWanted) return;
    const timer = setTimeout(() => {
      setLoginWanted(false);
      setLoadError(LOAD_FAILED);
    }, LOGIN_WAIT_MS);
    return () => clearTimeout(timer);
  }, [loginWanted]);

  const openLogin = useCallback(() => {
    setLoadError("");
    setWanted(true);
    // Open the chooser first. A locked or silent injected wallet must not block email, passkey or X.
    setLoginWanted(true);
    stopWatchingWallet.current?.();
    stopWatchingWallet.current = watchSelectedInjectedWallet({
      onTimeout: () => setLoadError(INJECTED_LOGIN_TIMEOUT_MESSAGE),
    });
  }, []);
  const onLoginOpened = useCallback(() => setLoginWanted(false), []);

  useEffect(() => () => stopWatchingWallet.current?.(), []);

  const value = useMemo<WalletSessionValue>(() => {
    const core = session ?? SIGNED_OUT;
    return {
      ...core,
      connectError: core.connectError || loadError,
      clearConnectError: () => {
        setLoadError("");
        core.clearConnectError();
      },
      connect: session ? core.connect : async () => openLogin(),
      openLogin,
      loginPending: loginWanted,
      warmUp,
    };
  }, [session, loadError, loginWanted, openLogin, warmUp]);

  // The transaction guard stops a request made for an account that is no longer the one on screen.
  useEffect(() => setGuardSession(value.account), [value.account]);

  return (
    <WalletSessionContext.Provider value={value}>
      {children}
      {loadError ? (
        <p role="alert" className="fixed inset-x-0 top-0 z-[10000] border-b border-line bg-paper px-3 py-2 text-sm text-ink">
          {loadError}
        </p>
      ) : null}
      {Bridge ? (
        <BridgeBoundary onError={loadFailed}>
          <Bridge onSession={setSession} loginWanted={loginWanted} onLoginOpened={onLoginOpened} />
        </BridgeBoundary>
      ) : null}
    </WalletSessionContext.Provider>
  );
}

/** Wallet code that crashes must not take the page with it. */
class BridgeBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
