"use client";

import { useLocale } from "@/components/LocaleProvider";

/** One English sentence from library code, shown in the language of the page. */
export function Tx({ text }: { text: string }) {
  const { tx } = useLocale();
  return <>{tx(text)}</>;
}
