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
  assert.equal(zh.get("docs_page.getAWalletWithSome"), "准备一个备有 OKB 的钱包");
  assert.equal(zh.get("docs_page.analyticsTitle"), "数据 | {v0}");
});

/** English UI strings a Chinese page would otherwise show as-is. Brand names, tickers and addresses are left out. */
const KNOWN_ENGLISH_UI: { key: string; english: string }[] = [
  { key: "docs_page.getAWalletWithSome", english: "Get a wallet with some OKB" },
  { key: "token_address_opengraphimage.marketCap", english: "Market cap" },
  { key: "ConnectModal.connectWallet", english: "Connect Wallet" },
  { key: "NotFoundPage.launchAToken", english: "Launch a token" },
  { key: "privacy_page.privacyPolicy", english: "Privacy Policy" },
  { key: "privacy_page.termsOfUse", english: "Terms of Use" },
  { key: "profile_Holdings.noPriceYet", english: "No price yet" },
  { key: "token_TokenFigures.unknown", english: "Unknown" },
  { key: "runtime.publicBlockchainData", english: "Public blockchain data" },
  { key: "runtime.httpsOrIpfsLinkToYour", english: "https://... or ipfs://... link to your token image" },
  { key: "lang.toEn", english: "Switch to English" },
  { key: "WalletControls.copyAddress", english: "Copy address" },
  { key: "home_TokenTable.n24hVolume", english: "24h volume" },
  { key: "runtime.foundSoFar", english: "Found so far" },
  { key: "runtime.commentsCouldNotBeLoaded", english: "Comments couldn't be loaded right now. Reload the page to try again." },
  { key: "runtime.theLaunchWasCancelledOrReplaced", english: "The launch was cancelled or replaced in your wallet, so no token was created. You can try again." },
  { key: "runtime.writeTheInitialBuyWithoutAComma", english: "Write the initial buy without a comma, for example 1000 or 0.5." },
];

function hasHan(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

test("a Chinese route does not keep known English UI strings", () => {
  const en = catalogLeaves(readFileSync(new URL("../../messages/en.ts", import.meta.url), "utf8"));
  const zh = catalogLeaves(readFileSync(new URL("../../messages/zh-CN.ts", import.meta.url), "utf8"));
  for (const item of KNOWN_ENGLISH_UI) {
    assert.equal(en.get(item.key), item.english, item.key);
    const translated = zh.get(item.key) ?? "";
    assert.notEqual(translated, item.english, item.english);
    assert.ok(hasHan(translated), item.key + " -> " + translated);
  }
});

test("price and volume fallbacks are translated before a Chinese page shows them", () => {
  const files = [
    "components/home/TokenTable.tsx",
    "components/token/TokenHero.tsx",
    "components/token/TradeTab.tsx",
    "components/token/TokenFigures.tsx",
    "components/leaderboard/LeaderboardView.tsx",
  ];
  for (const file of files) {
    const source = readFileSync(new URL("../../" + file, import.meta.url), "utf8");
    if (source.includes("tokenPriceText(")) {
      assert.match(source, /tx\(tokenPriceText\(|Tx text=\{tokenPriceText\(/, file);
    }
    if (source.includes("volumeText(")) {
      assert.match(source, /tx\(volumeText\(|Tx text=\{volumeText\(/, file);
    }
  }
});

test("known English UI strings are not left as raw copy in page components", () => {
  const leftovers = [
    "https://... or ipfs://... link to your token image",
    'aria-label={"Trade " + token.name}',
    'placeholder="https://...',
    "Public blockchain data",
    "Whether you prefer the grid or the list on the home page.",
    "% tax",
    "% token tax",
    "Comments couldn't be loaded right now.",
    "OKPad can't store comments for good yet",
  ];
  const steps = readFileSync(new URL("../../components/home/LaunchSteps.tsx", import.meta.url), "utf8");
  assert.match(steps, /<Tx text=\{step\.body\}|<T k=\{step\.body\}/);
  const files = [
    "components/ArtworkField.tsx",
    "components/home/TokenTable.tsx",
    "components/home/TokenCard.tsx",
    "components/home/TrendingRow.tsx",
    "components/home/LaunchSteps.tsx",
    "components/home/Sparkline.tsx",
    "components/token/TradePanel.tsx",
    "components/token/TokenFigures.tsx",
    "components/TokenComments.tsx",
    "app/privacy/page.tsx",
    "app/terms/page.tsx",
  ];
  for (const file of files) {
    const source = readFileSync(new URL("../../" + file, import.meta.url), "utf8");
    for (const text of leftovers) {
      assert.equal(source.includes(text), false, file + " still has: " + text);
    }
  }
});
