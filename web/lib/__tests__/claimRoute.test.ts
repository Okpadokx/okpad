import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { appTabFromQuery, appTabHref, claimRedirectPath } from "../appTab.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("the claim section is labelled Claim in the desktop and phone nav", () => {
  const app = read("components/LaunchApp.tsx");
  const header = read("components/SiteHeader.tsx");
  const phone = read("components/SitePhoneNav.tsx");
  const tokenBar = read("components/token/PhoneBar.tsx");
  for (const src of [app, header, phone, tokenBar]) {
    assert.match(src, /label: "Claim"/);
    assert.doesNotMatch(src, /label: "Earn"/);
  }
  assert.match(header, /href: "\/claim"/);
  assert.equal(appTabHref("earn"), "/claim");
});

test("/earn redirects to /claim and keeps the query string", () => {
  assert.equal(claimRedirectPath(""), "/claim");
  assert.equal(claimRedirectPath("?ref=abc&tab=earn"), "/claim?ref=abc&tab=earn");
  const route = read("app/earn/route.ts");
  assert.match(route, /claimRedirectPath/);
  assert.match(route, /308/);
  assert.match(read("app/claim/page.tsx"), /Claim \|/);
  assert.match(read("app/claim/page.tsx"), /initialTab="earn"/);
});

test("old tab=earn links and tab=claim both open the claim section", () => {
  assert.equal(appTabFromQuery("earn"), "earn");
  assert.equal(appTabFromQuery("claim"), "earn");
  assert.equal(appTabFromQuery("trade"), "trade");
  assert.equal(appTabFromQuery("nope"), null);
});
