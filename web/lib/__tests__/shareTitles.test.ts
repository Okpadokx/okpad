/** Titles and share cards must not offer a token that can't be traded on OKPad. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: { mocks: { "@/lib/snapshotCache": ["findToken"], "@/components/TokenView": ["TokenView"], "@/lib/i18n/server": ["localizedPath", "requestLocale", "serverText"] } },
});
// The shared loader's navigation mock has no notFound. Give this test the 404 export the page imports.
const navigationLoader = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/navigation") {
    return { url: "data:text/javascript,export function notFound(){throw new Error(404)}", shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
`;
register("data:text/javascript," + encodeURIComponent(navigationLoader));
let answer: unknown;
(globalThis as Record<string, unknown>).__mocks = {
  "@/lib/snapshotCache": { findToken: async () => { if (answer instanceof Error) throw answer; return answer; } },
  "@/components/TokenView": { TokenView: () => null },
  "next/navigation": { notFound: () => { throw new Error("404"); } },
  "@/lib/i18n/server": { localizedPath: async (path: string) => path, requestLocale: async () => "en", serverText: async () => ({ tx: (text: string) => text }) },
};
const token = await import("../../app/token/[address]/page.tsx" as string);
const profile = await import("../../app/profile/[address]/layout.tsx" as string);
const ADDRESS = "0xa8bF4f24A2462EEa648c24f2Dd6c371585Bb0000";
const meta = (page: { generateMetadata: (p: unknown) => Promise<Record<string, unknown>> }, address = ADDRESS) => page.generateMetadata({ params: Promise.resolve({ address }) });
const nothing = { token: null, impersonation: false };

test("an address that was never launched here is not offered for trading", async () => {
  answer = { snapshot: nothing, check: "unknown" };
  const found = await meta(token);
  assert.equal(found.title, "Token not found | OKPad");
  assert.doesNotMatch(JSON.stringify(found), /Trade/);
});

test("a fake OKPad token is named as one", async () => {
  answer = { snapshot: { token: null, impersonation: true }, check: "launched" };
  const found = await meta(token);
  assert.equal(found.title, "Unofficial token | OKPad");
  assert.doesNotMatch(JSON.stringify(found), /Trade/);
});

test("when X Layer does not answer, the title does not claim that the token is missing", async () => {
  for (answer of [{ snapshot: nothing, check: "unsure" }, new Error("down")]) assert.match(String((await meta(token)).title), /0xa8bF/);
});

test("the share picture follows the same rule", () => {
  const image = readFileSync(new URL("../../app/token/[address]/opengraph-image.tsx", import.meta.url), "utf8");
  assert.match(image, /impersonation \? "Unofficial token" : snapshot \|\| !address \? "Token not found"/);
});

test("a wallet page is titled with its wallet", async () => {
  assert.equal((await meta(profile)).title, "0xa8bF…0000 | OKPad");
  assert.equal((await meta(profile, "abc")).title, "Profile not found | OKPad");
});
