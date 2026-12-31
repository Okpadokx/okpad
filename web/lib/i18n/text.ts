import { Fragment, createElement, type ReactElement, type ReactNode } from "react";
import type { Locale } from "./locale";

/**
 * The English sentence in the source is also the key of its translation, so English pages carry no
 * catalog at all. Values in a sentence are {0}, {1}; tags are <0>...</0>.
 */
export type Catalog = Readonly<Record<string, string>>;

export type TextValue = string | number | bigint | null | undefined | Lit;

export type Text = {
  locale: Locale;
  /** Text written right there: t("Copy address") or t`Buy ${symbol}`. */
  t: (text: string | TemplateStringsArray, ...values: TextValue[]) => string;
  /** Text that comes from elsewhere in English: a label in a list, an error from lib/, "$1.20M", "5m ago". Never a token's name. */
  tx: <S extends string | null | undefined>(text: S) => S;
  /** What <T> shows. */
  rich: (children: ReactNode) => ReactNode;
};

/** A value inside <T>. It is never translated and may move within the sentence. */
export function v(value: ReactNode): ReactElement {
  return createElement(Fragment, null, value);
}

export class Lit {
  constructor(readonly text: string) {}
  toString() {
    return this.text;
  }
}
/** A piece of the sentence itself inside t`...`, such as a plural ending. */
export function lit(text: string): Lit {
  return new Lit(text);
}

export function join(text: string | TemplateStringsArray, values: TextValue[]): string {
  return typeof text === "string" ? text : text.reduce((all, part, i) => all + String(values[i - 1] ?? "") + part);
}

export const english: Text = {
  locale: "en",
  t: (text, ...values) => join(text, values),
  tx: (text) => text,
  rich: (children) => children,
};
