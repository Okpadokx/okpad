import { en, type Messages } from "@/messages/en";
import { zhCN } from "@/messages/zh-CN";
import type { Locale } from "./locale";

export type { Messages };

const CATALOG: Record<Locale, Messages> = { en, "zh-CN": zhCN };

export function messagesFor(locale: Locale): Messages {
  return CATALOG[locale] ?? en;
}

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? (P extends "" ? K : `${P}.${K}`) : Leaves<T[K], P extends "" ? K : `${P}.${K}`>;
}[keyof T & string];

/** A dotted key such as "lang.switchLabel". */
export type MessageKey = Leaves<Messages>;

export type MessageVars = Record<string, string | number>;

function lookup(messages: Messages, key: string): string | undefined {
  let node: unknown = messages;
  for (const part of key.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

export function fillMessage(template: string, vars?: MessageVars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/** Text for a key in one language. Falls back to English, then to the key itself. */
export function translate(locale: Locale, key: MessageKey, vars?: MessageVars): string {
  const text = lookup(messagesFor(locale), key) ?? lookup(en, key) ?? key;
  return fillMessage(text, vars);
}

export type Translate = (key: MessageKey, vars?: MessageVars) => string;

export function translatorFor(locale: Locale): Translate {
  return (key, vars) => translate(locale, key, vars);
}

/**
 * Translates text that a library function produced in English, by finding the key whose English
 * value is that text. Library code (trade checks, wallet errors, form checks) keeps returning the
 * English sentence it always returned, so its tests and callers do not change; the component that
 * shows the sentence passes it through here. Sentences with values filled in are matched against
 * the English template, and the values are put back into the translation.
 */
type ReverseEntry = { key: string; pattern?: RegExp; names?: string[] };

let reverseIndex: Map<string, ReverseEntry[]> | null = null;
let templateIndex: ReverseEntry[] | null = null;

function leaves(node: unknown, prefix: string, out: [string, string][]) {
  if (typeof node === "string") {
    out.push([prefix, node]);
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) leaves(v, prefix ? prefix + "." + k : k, out);
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildIndexes() {
  const all: [string, string][] = [];
  leaves(en, "", all);
  reverseIndex = new Map();
  templateIndex = [];
  for (const [key, text] of all) {
    const list = reverseIndex.get(text) ?? [];
    list.push({ key });
    reverseIndex.set(text, list);
    if (/\{\w+\}/.test(text)) {
      const names: string[] = [];
      const parts = text.split(/(\{\w+\})/);
      const source = parts
        .map((part) => {
          const m = /^\{(\w+)\}$/.exec(part);
          if (m) {
            names.push(m[1]);
            return "(.+?)";
          }
          return escapeRegExp(part);
        })
        .join("");
      templateIndex.push({ key, pattern: new RegExp("^" + source + "$", "s"), names });
    }
  }
  // Longer templates first, so the most specific one wins.
  templateIndex.sort((a, b) => b.key.length - a.key.length);
}

export function translateText(locale: Locale, text: string): string {
  if (locale === "en" || !text) return text;
  if (!reverseIndex || !templateIndex) buildIndexes();
  const exact = reverseIndex!.get(text);
  if (exact && exact.length > 0) return translate(locale, exact[0].key as MessageKey);
  const trimmed = text.trim();
  if (trimmed !== text) {
    const inner = translateText(locale, trimmed);
    if (inner !== trimmed) return text.replace(trimmed, inner);
  }
  for (const entry of templateIndex!) {
    const m = entry.pattern!.exec(text);
    if (!m) continue;
    const vars: MessageVars = {};
    entry.names!.forEach((name, i) => {
      vars[name] = m[i + 1];
    });
    const translated = lookup(messagesFor(locale), entry.key);
    if (translated === undefined) continue;
    return fillMessage(translated, vars);
  }
  return text;
}
