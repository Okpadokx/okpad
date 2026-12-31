/** What every page shares: a way past the header for keyboards, and a footer that stays at the bottom. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const files = ["app", "components"].flatMap((dir) =>
  (readdirSync(new URL(dir, root), { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => `${dir}/${f}`),
);
const source = new Map(files.map((file) => [file, readFileSync(new URL(file, root), "utf8")]));

test("the skip link comes with the header, and every page has the place it leads to", () => {
  assert.match(source.get("components/SiteHeader.tsx")!, /href="#main" className="skip-link"/);
  const pages = [...source].filter(([, text]) => /<main\b/.test(text));
  assert.ok(pages.length >= 10);
  for (const [file, text] of pages) assert.match(text, /<main id="main"/, file);
  // Only the home app has a header of its own.
  assert.deepEqual([...source].filter(([, text]) => text.includes('className="skip-link"')).map(([file]) => file).sort(), ["components/LaunchApp.tsx", "components/SiteHeader.tsx"]);
});

test("short pages push the footer to the bottom of the window", () => {
  for (const [file, text] of source) {
    if (/<SiteFooter\b/.test(text)) assert.match(text, /className="flex min-h-screen flex-col /, file);
    if (/<main\b/.test(text) && file !== "app/moderate/page.tsx") assert.match(text, /<main id="main" className="[^"]*\bw-full\b[^"]*\bflex-1\b/, file);
  }
});

test("the sitemap lists every page that the footer links to", () => {
  const sitemap = readFileSync(new URL("app/sitemap.ts", root), "utf8");
  const linked = [...source.get("components/SiteFooter.tsx")!.matchAll(/href: "(\/[a-z]+)"/g)].map((m) => m[1]!);
  assert.ok(linked.length >= 6);
  for (const path of linked) assert.ok(sitemap.includes(`"${path}"`), path);
});
