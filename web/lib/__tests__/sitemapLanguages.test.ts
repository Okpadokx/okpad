import assert from "node:assert/strict";
import test from "node:test";
import { pageLanguageUrls } from "../i18n/sitemap.ts";

test("Chinese sitemap URLs are advertised only when enabled", () => {
  assert.deepEqual(pageLanguageUrls("/docs", "https://example.com/", false), { en: "https://example.com/docs" });
  assert.deepEqual(pageLanguageUrls("/docs", "https://example.com/", true), {
    en: "https://example.com/docs", "zh-CN": "https://example.com/zh/docs",
  });
  assert.deepEqual(pageLanguageUrls("/", "https://example.com", true), {
    en: "https://example.com/", "zh-CN": "https://example.com/zh",
  });
});
