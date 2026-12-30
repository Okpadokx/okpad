import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  localeFromPathname,
  localizeHref,
  stripLocalePrefix,
  switchLocaleHref,
} from "../i18n/locale.ts";

test("Chinese addresses live under /zh and English stays at the root", () => {
  assert.equal(localeFromPathname("/"), "en");
  assert.equal(localeFromPathname("/docs"), "en");
  assert.equal(localeFromPathname("/zh"), "zh-CN");
  assert.equal(localeFromPathname("/zh/docs"), "zh-CN");
  assert.equal(localeFromPathname("/zhdocs"), "en");
  assert.equal(stripLocalePrefix("/zh"), "/");
  assert.equal(stripLocalePrefix("/zh/docs"), "/docs");
  assert.equal(localizeHref("/docs", "zh-CN"), "/zh/docs");
  assert.equal(localizeHref("/", "zh-CN"), "/zh");
  assert.equal(localizeHref("/?tab=launch", "zh-CN"), "/zh?tab=launch");
  assert.equal(localizeHref("/api/snapshot", "zh-CN"), "/api/snapshot");
  assert.equal(localizeHref("/docs", "en"), "/docs");
  assert.equal(switchLocaleHref("/zh/docs", "?x=1", "#fees", "en"), "/docs?x=1#fees");
  assert.equal(switchLocaleHref("/docs", "", "", "zh-CN"), "/zh/docs");
});

test("middleware remembers the saved language and never switches by IP or Accept-Language", () => {
  const middleware = readFileSync(new URL("../../middleware.ts", import.meta.url), "utf8");
  assert.match(middleware, /LOCALE_COOKIE/);
  assert.match(middleware, /saved === "zh-CN"/);
  assert.match(middleware, /never the IP address, never Accept-Language/);
  assert.equal(middleware.includes("accept-language"), false);
  assert.doesNotMatch(middleware, /x-forwarded-for|geo|country/i);
});

function catalogLeaves(source: string): Map<string, string> {
  const leaves = new Map<string, string>();
  const stack: { indent: number; key: string }[] = [];
  for (const line of source.split("\n")) {
    const open = /^(\s*)([A-Za-z0-9_]+):\s*\{/.exec(line);
    if (open) {
      const indent = open[1].length;
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      stack.push({ indent, key: open[2] });
      continue;
    }
    const leaf = /^(\s*)([A-Za-z0-9_]+):\s*"((?:\\.|[^"\\])*)"/.exec(line);
    if (leaf) {
      const indent = leaf[1].length;
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      leaves.set([...stack.map((item) => item.key), leaf[2]].join("."), leaf[3]);
      continue;
    }
    if (/^\s*\},?\s*$/.test(line)) {
      const indent = line.length - line.trimStart().length;
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    }
  }
  return leaves;
}

function marks(text: string): string[] {
  return [...text.matchAll(/\{\w+\}|<\/?t\d+>/g)].map((match) => match[0]).sort();
}

test("English and Simplified Chinese catalogs have the same keys and placeholders", () => {
  const en = catalogLeaves(readFileSync(new URL("../../messages/en.ts", import.meta.url), "utf8"));
  const zh = catalogLeaves(readFileSync(new URL("../../messages/zh-CN.ts", import.meta.url), "utf8"));
  assert.ok(en.size > 1000, "expected the English catalog to hold the site text");
  assert.deepEqual([...zh.keys()].sort(), [...en.keys()].sort());
  const mismatched: string[] = [];
  for (const [key, text] of en) {
    const translated = zh.get(key) ?? "";
    if (marks(text).join("|") !== marks(translated).join("|")) mismatched.push(key);
  }
  assert.deepEqual(mismatched, []);
  assert.equal(zh.get("docs_page.getAWalletWithSome"), "准备一个有一些 OKB 的钱包");
  assert.equal(zh.get("docs_page.analyticsTitle"), "数据 | {v0}");
});
