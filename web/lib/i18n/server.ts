import { cache } from "react";
import { headers } from "next/headers";
import { LOCALE_HEADER, isLocale, localizeHref, type Locale } from "./locale";
import { translate, translateText, type MessageKey, type MessageVars } from "./messages";

/** Language of the page being rendered on the server. */
export async function requestLocale(): Promise<Locale> {
  const value = (await headers()).get(LOCALE_HEADER);
  return isLocale(value) ? value : "en";
}

/** Canonical path of a page in the language being rendered: /docs in English, /zh/docs in Chinese. */
export async function localizedPath(path: string): Promise<string> {
  return localizeHref(path, await requestLocale());
}

// React cache is per request on the server, so one request's language never leaks into another.
const localeBox = cache((): { locale: Locale } => ({ locale: "en" }));

/** Called by the root layout before the page renders. */
export function rememberRequestLocale(locale: Locale) {
  localeBox().locale = locale;
}

export type ServerText = {
  locale: Locale;
  t: (key: MessageKey, vars?: MessageVars) => string;
  /** Translates a sentence written in English, such as a label from a list or a library message. */
  tx: (text: string) => string;
};

/**
 * Text helpers for server components. The root layout calls rememberRequestLocale first.
 * Only use this while rendering on the server.
 */
export async function serverText(): Promise<ServerText> {
  // Read the request header directly. The root layout and the page can render at the same time,
  // so a value the layout stores may not be set yet when the page asks for its text.
  const locale = await requestLocale();
  return {
    locale,
    t: (key, vars) => translate(locale, key, vars),
    tx: (text) => translateText(locale, text),
  };
}
