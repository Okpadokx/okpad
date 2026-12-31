"use client";

import { useEffect } from "react";
import { useLocale } from "@/components/LocaleProvider";

export const TOKEN_SEARCH_SELECTOR = "[data-token-search]";
export const FOCUS_TOKEN_SEARCH_EVENT = "okpad:focus-token-search";
export const CLEAR_TOKEN_SEARCH_EVENT = "okpad:clear-token-search";
export const OPEN_JUMP_SEARCH_EVENT = "okpad:open-jump-search";
export const FOCUS_SEARCH_PARAM = "focusSearch";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest("[contenteditable='true'], [role='textbox']"));
}

function visibleSearch(): HTMLInputElement | null {
  const inputs = Array.from(document.querySelectorAll<HTMLInputElement>(TOKEN_SEARCH_SELECTOR));
  return inputs.find((input) => input.offsetParent !== null || input.getClientRects().length > 0) ?? null;
}

/**
 * Global "/" shortcut: focuses the main token search bar (switching to Explore if needed),
 * or opens the jump search on pages without a feed search. Escape clears, then blurs.
 */
export function SearchShortcut() {
  const { href: localize } = useLocale();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (isTypingTarget(event.target)) return;
        event.preventDefault();
        const input = visibleSearch();
        if (input) {
          input.focus({ preventScroll: false });
          input.select();
          return;
        }
        // Ask the home app to switch to Explore and focus its search.
        const detail = { handled: false };
        window.dispatchEvent(new CustomEvent(FOCUS_TOKEN_SEARCH_EVENT, { detail }));
        if (detail.handled) return;
        const jump = { handled: false };
        window.dispatchEvent(new CustomEvent(OPEN_JUMP_SEARCH_EVENT, { detail: jump }));
        // Pages without a token search or jump dialog (e.g. docs) go to the feed search.
        if (!jump.handled) window.location.assign(localize("/?tab=explore&" + FOCUS_SEARCH_PARAM + "=1"));
        return;
      }
      if (event.key === "Escape") {
        const active = document.activeElement;
        if (active instanceof HTMLInputElement && active.matches(TOKEN_SEARCH_SELECTOR)) {
          if (active.value) {
            window.dispatchEvent(new Event(CLEAR_TOKEN_SEARCH_EVENT));
          } else {
            active.blur();
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
