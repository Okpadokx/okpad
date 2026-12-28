"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export const KAIRO_EVENT = "okpad:easter-egg";
const STORAGE_KEY = "okpad:kairo:discoveries";
const KONAMI = ["arrowup", "arrowup", "arrowdown", "arrowdown", "arrowleft", "arrowright", "arrowleft", "arrowright", "b", "a"];
const WORD = "kairo";

const NOTES = [
  "Liquidity is locked. Your bags are not. Size accordingly.",
  "Check the quote pair before you check the chart.",
  "Slippage is a setting, not a suggestion.",
  "Read the contract. Then read it again.",
  "A green candle is not a thesis.",
  "Gas on X Layer is cheap. Bad entries are not.",
  "Permanent LP lock means nobody pulls the pool. It does not mean nobody sells.",
  "Uniswap V3 ranges are narrow. So is most patience.",
  "If you cannot explain the tax, do not pay it.",
  "Take profit is a plan. Hoping is not.",
];

type LiveInfo = {
  chainId: number | null;
  blockNumber: string | null;
  tokenCount: number | null;
};

function isEditable(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function triggerKairo() {
  window.dispatchEvent(new CustomEvent(KAIRO_EVENT));
}

export function KairoVersionMark() {
  const taps = useRef(0);
  const timer = useRef<number | null>(null);
  return (
    <button
      type="button"
      aria-label="OKPad version v1.4"
      className="tabular text-mute/70 hover:text-mute"
      onClick={() => {
        taps.current += 1;
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          taps.current = 0;
        }, 2500);
        if (taps.current >= 5) {
          taps.current = 0;
          triggerKairo();
        }
      }}
    >
      v1.4
    </button>
  );
}

function KairoMascot() {
  return (
    <svg
      width="132"
      height="132"
      viewBox="0 0 32 32"
      shapeRendering="crispEdges"
      role="img"
      aria-label="Kairo, a hooded terminal operator"
      className="kairo-float shrink-0"
    >
      <defs>
        <clipPath id="kairo-visor-clip">
          <rect x="9" y="13" width="14" height="4" />
        </clipPath>
      </defs>
      {/* ears */}
      <rect x="6" y="2" width="4" height="2" fill="#D7DCE6" />
      <rect x="5" y="4" width="6" height="2" fill="#D7DCE6" />
      <rect x="7" y="4" width="2" height="2" fill="#3B4252" />
      <rect x="22" y="2" width="4" height="2" fill="#D7DCE6" />
      <rect x="21" y="4" width="6" height="2" fill="#D7DCE6" />
      <rect x="23" y="4" width="2" height="2" fill="#3B4252" />
      {/* hood */}
      <rect x="8" y="6" width="16" height="2" fill="#C9CFDB" />
      <rect x="6" y="8" width="20" height="2" fill="#AEB6C6" />
      <rect x="5" y="10" width="22" height="10" fill="#9AA3B5" />
      <rect x="6" y="20" width="20" height="2" fill="#8B93A7" />
      {/* hood inner shadow */}
      <rect x="8" y="9" width="16" height="1" fill="#6B7385" />
      {/* face */}
      <rect x="8" y="10" width="16" height="11" fill="#0B0D12" />
      <rect x="9" y="10" width="14" height="1" fill="#161A23" />
      {/* visor */}
      <rect x="8" y="12" width="16" height="6" fill="#05070B" stroke="#1C222D" strokeWidth="0.5" />
      <rect x="9" y="13" width="14" height="4" fill="#0A1628" />
      <rect x="10" y="14" width="3" height="2" fill="#60A5FA" />
      <rect x="19" y="14" width="3" height="2" fill="#60A5FA" />
      <g clipPath="url(#kairo-visor-clip)">
        <rect className="kairo-scan" x="9" y="13" width="2" height="4" fill="#BFDBFE" opacity="0.55" />
      </g>
      {/* muzzle */}
      <rect x="14" y="18" width="4" height="2" fill="#1A1F2B" />
      <rect x="15" y="18" width="2" height="1" fill="#8B93A7" />
      {/* shoulders / cloak */}
      <rect x="9" y="22" width="14" height="2" fill="#3B4252" />
      <rect x="6" y="24" width="20" height="2" fill="#2A3040" />
      <rect x="4" y="26" width="24" height="4" fill="#1C222D" />
      <rect x="4" y="26" width="24" height="1" fill="#2A3040" />
      {/* chest terminal */}
      <rect x="13" y="25" width="6" height="4" fill="#05070B" stroke="#3B82F6" strokeWidth="0.5" />
      <rect x="14" y="26" width="3" height="1" fill="#60A5FA" />
      <rect x="14" y="28" width="2" height="1" fill="#3B82F6" />
    </svg>
  );
}

export function TraderEasterEgg() {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState(0);
  const [note, setNote] = useState(0);
  const [live, setLive] = useState<LiveInfo | null>(null);
  const [liveState, setLiveState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const openRef = useRef(false);

  const show = useCallback(() => {
    if (openRef.current) return;
    openRef.current = true;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let count = 0;
    try {
      count = Number(window.localStorage.getItem(STORAGE_KEY) || "0") || 0;
    } catch {
      count = 0;
    }
    count += 1;
    try {
      window.localStorage.setItem(STORAGE_KEY, String(count));
    } catch {
      /* storage unavailable */
    }
    setFound(count);
    setNote(Math.floor(Math.random() * NOTES.length));
    setOpen(true);
  }, []);

  const hide = useCallback(() => {
    if (!openRef.current) return;
    openRef.current = false;
    setOpen(false);
    returnFocus.current?.focus?.();
  }, []);

  useEffect(() => {
    let konamiIndex = 0;
    let typed = "";

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && openRef.current) {
        hide();
        return;
      }
      if (isEditable(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();

      konamiIndex = key === KONAMI[konamiIndex] ? konamiIndex + 1 : key === KONAMI[0] ? 1 : 0;
      if (konamiIndex === KONAMI.length) {
        konamiIndex = 0;
        typed = "";
        show();
        return;
      }

      if (key.length === 1 && /[a-z]/.test(key)) {
        typed = (typed + key).slice(-WORD.length);
        if (typed === WORD) {
          typed = "";
          show();
        }
      }
    };

    const onSummon = () => show();
    window.addEventListener("keydown", onKey);
    window.addEventListener(KAIRO_EVENT, onSummon);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(KAIRO_EVENT, onSummon);
    };
  }, [show, hide]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    let cancelled = false;
    setLiveState("loading");
    fetch("/api/snapshot?chain=mainnet", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("snapshot");
        return response.json();
      })
      .then((data: { chainId?: number | null; blockNumber?: string | null; tokens?: unknown[] }) => {
        if (cancelled) return;
        setLive({
          chainId: typeof data.chainId === "number" ? data.chainId : null,
          blockNumber: typeof data.blockNumber === "string" ? data.blockNumber : null,
          tokenCount: Array.isArray(data.tokens) ? data.tokens.length : null,
        });
        setLiveState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setLive(null);
        setLiveState("error");
      });

    const onTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>('button, [href], input, [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => !el.hasAttribute("disabled"));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onTab);
    return () => {
      cancelled = true;
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onTab);
    };
  }, [open]);

  if (!open) return null;

  const dash = "--";
  const block = live?.blockNumber ? Number(live.blockNumber).toLocaleString("en-US") : dash;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/70 p-3 sm:items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) hide();
      }}
    >
      <style>{`
        @keyframes kairo-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
        @keyframes kairo-scan { 0% { transform: translateX(0); } 100% { transform: translateX(12px); } }
        .kairo-float { animation: kairo-float 4s ease-in-out infinite; }
        .kairo-scan { animation: kairo-scan 2.4s linear infinite alternate; }
        @media (prefers-reduced-motion: reduce) { .kairo-float, .kairo-scan { animation: none; } }
      `}</style>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="kairo-title"
        className="panel max-h-[92vh] w-full max-w-md overflow-y-auto overflow-x-hidden text-sm text-ink shadow-none"
      >
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-3">
          <h2 id="kairo-title" className="tabular min-w-0 text-xs tracking-wide text-ink">
            KAIRO // X LAYER TERMINAL OPERATOR
          </h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close"
            onClick={hide}
            className="shrink-0 border border-hairline px-2 py-0.5 text-mute hover:text-ink"
          >
            ×
          </button>
        </div>

        <div className="flex items-center gap-4 px-4 py-4">
          <KairoMascot />
          <div className="min-w-0">
            <p className="text-mute">Easter egg discovered</p>
            <p className="tabular mt-1 text-lg text-ink">Found ×{found}</p>
            <p className="mt-2 text-xs text-mute">You found the operator. Keep this between us.</p>
          </div>
        </div>

        <div className="border-t border-hairline px-4 py-3">
          <p className="text-xs text-mute">X Layer Mainnet</p>
          {liveState === "error" ? (
            <p className="mt-2 text-xs text-mute">Live chain data is unavailable right now.</p>
          ) : (
            <dl className="mt-2 grid grid-cols-3 gap-2">
              <div className="min-w-0">
                <dt className="text-xs text-mute">Chain ID</dt>
                <dd className="tabular text-ink">{liveState === "ready" && live?.chainId !== null ? live?.chainId : dash}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-mute">Block</dt>
                <dd className="tabular truncate text-ink">{liveState === "ready" ? block : dash}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-mute">Tokens launched</dt>
                <dd className="tabular text-ink">{liveState === "ready" && live?.tokenCount !== null ? live?.tokenCount : dash}</dd>
              </div>
            </dl>
          )}
        </div>

        <div className="border-t border-hairline px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-mute">Operator note</p>
            <button
              type="button"
              onClick={() => setNote((n) => (n + 1) % NOTES.length)}
              className="border border-hairline px-2 py-0.5 text-xs text-ink hover:bg-raised"
            >
              Next note
            </button>
          </div>
          <p className="mt-2 min-h-[2.5rem] text-ink">{NOTES[note]}</p>
        </div>

        <div className="border-t border-hairline px-4 py-3">
          <p className="text-xs text-mute">Keyboard shortcuts</p>
          <ul className="mt-2 space-y-1.5 text-xs">
            <li className="flex items-start justify-between gap-3">
              <span className="tabular shrink-0 text-ink">⌘K / Ctrl+K</span>
              <span className="text-right text-mute">Search</span>
            </li>
            <li className="flex items-start justify-between gap-3">
              <span className="tabular shrink-0 text-ink">Esc</span>
              <span className="text-right text-mute">Close modals</span>
            </li>
            <li className="flex items-start justify-between gap-3">
              <span className="shrink-0 font-sans text-ink">↑ ↑ ↓ ↓ ← → ← → B A</span>
              <span className="text-right text-mute">Summon Kairo</span>
            </li>
            <li className="flex items-start justify-between gap-3">
              <span className="tabular shrink-0 text-ink">kairo</span>
              <span className="text-right text-mute">Summon Kairo</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
