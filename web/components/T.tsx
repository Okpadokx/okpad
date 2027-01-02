"use client";

import { Fragment, cloneElement, isValidElement, type ReactNode } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { fillMessage, type MessageKey } from "@/lib/i18n/messages";

export type TVars = Record<string, ReactNode>;

/**
 * One piece of text from the message files, in the language of the page.
 * {name} placeholders are filled from vars. <name>...</name> tags in the text are filled from parts,
 * so a link or a styled span can move to where the sentence needs it in another language.
 */
export function T({ k, vars, parts }: { k: MessageKey; vars?: TVars; parts?: Record<string, ReactNode> }) {
  const { t } = useLocale();
  const text = t(k);
  if (!parts && (!vars || Object.values(vars).every((v) => typeof v === "string" || typeof v === "number"))) {
    const plain: Record<string, string | number> = {};
    for (const [name, v] of Object.entries(vars ?? {})) plain[name] = v as string | number;
    return <>{fillMessage(text, plain)}</>;
  }
  return <>{render(text, vars ?? {}, parts ?? {})}</>;
}

function render(text: string, vars: TVars, parts: Record<string, ReactNode>): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\{(\w+)\}|<(\w+)>([\s\S]*?)<\/\2>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) {
      out.push(<Fragment key={i++}>{m[1] in vars ? vars[m[1]] : m[0]}</Fragment>);
    } else {
      const part = parts[m[2]];
      const inner = render(m[3], vars, parts);
      if (isValidElement(part)) {
        out.push(<Fragment key={i++}>{cloneElement(part as React.ReactElement<{ children?: ReactNode }>, undefined, inner.length ? inner : undefined)}</Fragment>);
      } else {
        out.push(<Fragment key={i++}>{part ?? inner}</Fragment>);
      }
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Renders a catalog-backed label supplied as English text. */
export function Tx({ text }: { text: string }) {
  const { tx } = useLocale();
  return <>{tx(text)}</>;
}
