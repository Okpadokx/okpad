"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";

type ToastItem = { id: number; message: string };

type ToastContextValue = {
  toast: (message: string) => void;
};

const ToastContext = createContext<ToastContextValue>({ toast: () => {} });

const TOAST_MS = 1800;

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

/** Lightweight monochrome toast host. Mounted once in AppProviders. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { tx } = useLocale();
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const timers = useRef<number[]>([]);

  const toast = useCallback((message: string) => {
    counter.current += 1;
    const id = counter.current;
    setItems((prev) => [...prev.slice(-2), { id, message }]);
    const timer = window.setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id));
    }, TOAST_MS);
    timers.current.push(timer);
  }, []);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) window.clearTimeout(timer);
    };
  }, []);

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed right-3 z-[70] flex flex-col items-end gap-1.5 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-4 md:right-4"
      >
        {items.map((item) => (
          <div
            key={item.id}
            role="status"
            className="tabular max-w-[calc(100vw-1.5rem)] truncate rounded-md border border-hairline bg-card px-3 py-2 text-xs text-ink shadow-lg"
          >
            {tx(item.message)}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
