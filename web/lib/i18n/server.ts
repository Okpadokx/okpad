import { headers } from "next/headers";
import { LOCALE_HEADER, isLocale, localizeHref, type Locale } from "./locale";

/** Language of the page being rendered on the server. */
export async function requestLocale(): Promise<Locale> {
  const value = (await headers()).get(LOCALE_HEADER);
  return isLocale(value) ? value : "en";
}

/** Canonical path of a page in the language being rendered: /docs in English, /zh/docs in Chinese. */
export async function localizedPath(path: string): Promise<string> {
  return localizeHref(path, await requestLocale());
}
