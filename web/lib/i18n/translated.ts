import { Fragment, cloneElement, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import type { Locale } from "./locale";
import { chineseFigure } from "./figures";
import { Lit, join, type Catalog, type Text, type TextValue } from "./text";

/** Everything a translated page needs. English pages never load this file. */

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

function fill(template: string, values: readonly unknown[], again: (text: string) => string): string {
  return template.replace(/\{(\d+)(!?)\}/g, (_, n: string, nested: string) => {
    const value = String(values[Number(n)] ?? "");
    return nested ? again(value) : value;
  });
}

type Template = { pattern: RegExp; to: string; weight: number };

/** Sentences with values, matched back to the template they came from. The one with the most fixed words wins. */
function templatesOf(catalog: Catalog): Template[] {
  return Object.entries(catalog)
    .filter(([key]) => /\{\d+\}/.test(key) && !/<\d/.test(key))
    .map(([key, to]) => {
      const fixed = key.split(/\{\d+\}/);
      const pattern = new RegExp("^" + fixed.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]+?)") + "$");
      return { pattern, to, weight: fixed.join("").length };
    })
    .filter((entry) => entry.weight > 1)
    .sort((a, b) => b.weight - a.weight);
}

const MAX_REMEMBERED = 400;

export function translated(locale: Locale, catalog: Catalog): Text {
  let templates: Template[] | null = null;
  const remembered = new Map<string, string>();

  const find = (text: string): string => {
    const key = tidy(text);
    if (!key) return text;
    const exact = catalog[key];
    if (exact !== undefined) return exact;
    const seen = remembered.get(key);
    if (seen !== undefined) return seen;
    templates ??= templatesOf(catalog);
    const figure = chineseFigure(key);
    let out = figure ?? text;
    for (const entry of figure === null ? templates : []) {
      const m = entry.pattern.exec(key);
      if (!m) continue;
      out = fill(entry.to, m.slice(1), find);
      break;
    }
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.set(key, out);
    return out;
  };

  return {
    locale,
    t: (text, ...values) => {
      if (typeof text === "string") return catalog[tidy(text)] ?? text;
      let key = text[0]!;
      const rest: TextValue[] = [];
      values.forEach((value, i) => {
        if (value instanceof Lit) key += value.text;
        else key += "{" + (rest.push(value) - 1) + "}";
        key += text[i + 1];
      });
      const to = catalog[tidy(key)];
      return to === undefined ? join(text, values) : fill(to, rest, find);
    },
    tx: (text) => (text ? (find(text) as typeof text) : text),
    rich: (children) => {
      const sentence = read(children);
      const to = catalog[tidy(sentence.key)];
      return to === undefined ? children : write(to, sentence);
    },
  };
}

type Sentence = { key: string; values: ReactNode[]; tags: ReactElement<{ children?: ReactNode }>[] };

/** The key of what is inside a <T>, worked out the same way as in scripts/i18n/source.mjs. */
function read(children: ReactNode, into: Sentence = { key: "", values: [], tags: [] }): Sentence {
  for (const child of Array.isArray(children) ? (children as ReactNode[]) : [children]) {
    if (typeof child === "string") into.key += child;
    else if (typeof child === "number" || typeof child === "bigint") into.key += "{" + (into.values.push(String(child)) - 1) + "}";
    else if (Array.isArray(child)) read(child, into);
    else if (isValidElement<{ children?: ReactNode }>(child)) {
      if (child.type === Fragment) into.key += "{" + (into.values.push(child.props.children) - 1) + "}";
      else {
        const n = into.tags.push(child) - 1;
        const before = into.key;
        into.key = "";
        if (child.props.children !== undefined) read(child.props.children, into);
        into.key = before + (into.key ? `<${n}>${into.key}</${n}>` : `<${n}/>`);
      }
    }
  }
  return into;
}

function write(template: string, sentence: Sentence): ReactNode {
  const out: ReactNode[] = [];
  const mark = /\{(\d+)\}|<(\d+)\/>|<(\d+)>([\s\S]*?)<\/\3>/g;
  let last = 0;
  for (let m = mark.exec(template); m; m = mark.exec(template)) {
    if (m.index > last) out.push(template.slice(last, m.index));
    last = m.index + m[0].length;
    const key = out.length;
    if (m[1]) out.push(createElement(Fragment, { key }, sentence.values[Number(m[1])]));
    else {
      const tag = sentence.tags[Number(m[2] ?? m[3])];
      if (tag) out.push(m[2] ? cloneElement(tag, { key }) : cloneElement(tag, { key }, write(m[4]!, sentence)));
    }
  }
  if (last < template.length) out.push(template.slice(last));
  return out.length === 1 ? out[0] : out;
}
