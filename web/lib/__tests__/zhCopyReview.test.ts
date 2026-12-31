import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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

const zh = catalogLeaves(readFileSync(new URL("../../messages/zh-CN.ts", import.meta.url), "utf8"));
const en = catalogLeaves(readFileSync(new URL("../../messages/en.ts", import.meta.url), "utf8"));
const burnView = readFileSync(new URL("../../components/burn/BurnView.tsx", import.meta.url), "utf8");
const buildPage = readFileSync(new URL("../../app/build/page.tsx", import.meta.url), "utf8");
const pairPicker = readFileSync(new URL("../../components/launch/PairPicker.tsx", import.meta.url), "utf8");

function zhText(key: string): string {
  const text = zh.get(key);
  assert.ok(text, "missing Chinese key " + key);
  return text!;
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? vars[name] : whole));
}

function stripMarks(text: string): string {
  return text.replace(/<\/?t\d+>/g, "").replace(/<\/?token>/g, "");
}

test("Chinese burn history renders both the burned amount and the OKB buyback cost", () => {
  assert.match(burnView, /burn_BurnView\.tokensBurnedForOkb/);
  assert.doesNotMatch(burnView, /releaseUi\.tokensBurnedFor/);
  const rendered = stripMarks(fill(zhText("burn_BurnView.tokensBurnedForOkb"), { v0: "1,000", v1: "2" }));
  assert.match(rendered, /1,000/);
  assert.match(rendered, /2/);
  assert.match(rendered, /OKB/);
  assert.match(rendered, /销毁/);
  assert.doesNotMatch(rendered, /已销毁的代币/);
  assert.notEqual(zhText("releaseUi.tokensBurnedFor"), "已销毁的代币");
});

test("Chinese burn-target copy permanently fixes the token address", () => {
  const text = zhText("releaseUi.burnChosen");
  assert.match(text, /永久确定该代币地址/);
  assert.doesNotMatch(text, /锁定该代币/);
  assert.match(text, /\{share\}/);
  assert.match(burnView, /releaseUi\.burnChosen/);
});

test("Chinese address search names a pairing token", () => {
  const found = zhText("launch_PairPickerSearch.listedPairFound");
  const unavailable = zhText("launch_PairPickerSearch.addressUnavailable");
  assert.match(found, /配对代币|可配对的代币/);
  assert.match(unavailable, /配对代币/);
  assert.doesNotMatch(found, /交易对/);
  assert.doesNotMatch(unavailable, /交易对/);
  assert.doesNotMatch(found, /已找到列出的交易对/);
  assert.doesNotMatch(unavailable, /不能作为交易对/);
  assert.match(zhText("buildCurrent.line27"), /配对代币/);
  assert.match(pairPicker, /Listed pair found\. Select it below to continue\./);
  assert.match(pairPicker, /This address is unavailable as a pair\. Only listed pairs can be selected\./);
  assert.equal(en.get("launch_PairPickerSearch.listedPairFound"), "Listed pair found. Select it below to continue.");
  assert.equal(en.get("launch_PairPickerSearch.addressUnavailable"), "This address is unavailable as a pair. Only listed pairs can be selected.");
});

test("Chinese creator-fee copy reads as creator income", () => {
  for (const key of [
    "releaseUi.connectCreatorAndHolder",
    "releaseUi.creatorFeesOnTrades",
    "buildCurrent.line9",
    "examplesCurrent.line16",
  ]) {
    const text = zhText(key);
    assert.match(text, /创建者手续费/, key);
    assert.doesNotMatch(text, /创建者费用/, key);
  }
  assert.match(zhText("releaseUi.connectCreatorAndHolder"), /创建者手续费收益/);
  assert.match(zhText("releaseUi.creatorFeesOnTrades"), /创建者手续费收益/);
});

test("Chinese holder-reward copy uses 持有者分红 across the claim flow", () => {
  const keys = [
    "earn_DividendList.holderRewards",
    "earn_DividendList.claimHolderRewards",
    "earn_DividendList.holderRewardsEnabled",
    "earn_DividendList.connectAWalletToClaim",
    "earn_DividendList.rewardsUnavailable",
    "earn_DividendList.noHolderRewards",
    "releaseUi.connectCreatorAndHolder",
    "examplesCurrent.line1",
    "TokenView.holdingPaysYouTheCreator",
    "runtime.theHolderDividendsTransactionFailedTry",
  ];
  for (const key of keys) {
    const text = zhText(key);
    assert.match(text, /分红/, key + " -> " + text);
    assert.doesNotMatch(text, /持有者奖励/, key + " -> " + text);
  }
  assert.equal(zhText("earn_DividendList.holderRewards"), "持有者分红");
  assert.equal(zhText("earn_DividendList.claimHolderRewards"), "领取持有者分红");
  assert.equal(zhText("examplesCurrent.line1"), "持有者分红");
});

test("Chinese build page how-it-works link is one complete sentence", () => {
  assert.match(buildPage, /buildCurrent\.beforeYouPick/);
  assert.doesNotMatch(buildPage, /buildCurrent\.line11/);
  assert.doesNotMatch(buildPage, /buildCurrent\.line12/);
  const text = zhText("buildCurrent.beforeYouPick");
  assert.equal(text, "选择前，请先了解<t0>运作方式</t0>。");
  assert.doesNotMatch(text, /^了解运作方式/);
  const rendered = stripMarks(text);
  assert.equal(rendered, "选择前，请先了解运作方式。");
});

test("Chinese GitHub labels translate tool names before interpolation", () => {
  assert.match(buildPage, /t\("buildCurrent\.line28", \{ v0: tx\(tool\.name\) \}\)/);
  assert.doesNotMatch(buildPage, /t\("buildCurrent\.line28", \{ v0: tool\.name \}\)/);
  const names = [
    ["Command line tool", "命令行工具"],
    ["Event indexer", "事件索引器"],
    ["MCP server for AI agents", "面向 AI 代理的 MCP 服务器"],
    ["Example scripts", "示例脚本"],
  ] as const;
  for (const [english, chinese] of names) {
    const enKey = [...en.entries()].find(([, value]) => value === english)?.[0];
    assert.ok(enKey, english);
    assert.equal(zh.get(enKey!), chinese, english);
    const label = fill(zhText("buildCurrent.line28"), { v0: chinese });
    assert.equal(label, "在 GitHub 上查看 " + chinese);
    assert.equal(label.includes(english), false, label);
  }
});

test("Chinese build copy calls a ticker 代币简称", () => {
  const line6 = zhText("buildCurrent.line6");
  const line51 = zhText("buildCurrent.line51");
  assert.match(line6, /代币简称/);
  assert.match(line51, /代币简称/);
  assert.doesNotMatch(line6, /名称、代码/);
  assert.doesNotMatch(line6, /代码和图片/);
  assert.doesNotMatch(line51, /名称、代码/);
});
