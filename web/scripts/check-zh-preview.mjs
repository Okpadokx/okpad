import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:3000";
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  async function inspect(locale, path) {
    await page.locator("html[lang='" + locale + "']").waitFor({ timeout: 90_000 });
    const links = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((nodes) =>
      Object.fromEntries(nodes.map((node) => [node.hreflang, new URL(node.href).pathname])));
    assert.equal(links.en, "/docs");
    assert.equal(links["zh-CN"], "/zh/docs");
    assert.equal(links["x-default"], "/docs");
    const canonicalLink = page.locator('link[rel="canonical"]');
    assert.equal(await canonicalLink.count(), 1);
    const canonical = await canonicalLink.getAttribute("href");
    assert.equal(new URL(canonical, origin).pathname, path);
  }
  async function switchTo(name, target) {
    const link = page.getByTestId("language-switch").first().getByRole("link", { name, exact: true });
    await link.waitFor({ timeout: 90_000 });
    await link.evaluate((node) => new Promise((resolve, reject) => {
      const started = Date.now();
      function ready() {
        if (Object.keys(node).some((key) => key.startsWith("__reactProps$") && typeof node[key]?.onClick === "function")) return resolve();
        if (Date.now() - started > 30_000) return reject(new Error("Language switch did not hydrate"));
        setTimeout(ready, 50);
      }
      ready();
    }));
    await Promise.all([page.waitForURL(origin + target, { timeout: 90_000 }), link.click()]);
  }
  const initial = await page.goto(origin + "/zh/docs?source=check#quick-start", { waitUntil: "domcontentloaded", timeout: 120_000 });
  assert.equal(initial.status(), 200);
  const html = await initial.text();
  assert.match(html.match(/<html[^>]*>/)?.[0] ?? "", /lang="zh-CN"/, "Chinese must be rendered on the server");
  const serverCanonical = html.match(/<link[^>]*rel="canonical"[^>]*href="([^"]+)"/)?.[1];
  assert.ok(serverCanonical, "The server must render a canonical URL");
  assert.equal(new URL(serverCanonical, origin).pathname, "/zh/docs");
  await inspect("zh-CN", "/zh/docs");
  assert.match(await page.locator("body").innerText(), /[\u3400-\u9fff]/);
  await switchTo("English", "/docs?source=check#quick-start");
  await inspect("en", "/docs");
  await switchTo("中文", "/zh/docs?source=check#quick-start");
  await inspect("zh-CN", "/zh/docs");
  const saved = (await page.context().cookies()).find((cookie) => cookie.name === "okpad_locale");
  assert.equal(saved?.value, "zh-CN");
  assert.deepEqual(errors, []);
  console.log("Chinese and English navigation, canonical URLs, alternate links and saved language passed.");
} finally {
  await browser.close();
}
