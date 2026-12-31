import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  SITE_CARD_CACHE,
  STATIC_OG_IMAGE,
  TOKEN_CARD_CACHE,
  shareCardsEnabled,
  shareMetadata,
  siteOgImageUrl,
  siteShareCopy,
  tokenHasTrades,
  tokenOgImageUrl,
  tokenShareCopy,
  type TokenShareSource,
} from "../shareCard.ts";

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

const token = (over: Partial<TokenShareSource> = {}): TokenShareSource => ({
  name: "Blue Cat",
  symbol: "BCAT",
  priceUsd: 0.0123,
  price: 12_300_000_000_000_000n,
  quoteDecimals: 18,
  quoteSymbol: "OKB",
  marketCap: 32n * 10n ** 18n,
  marketCapUsd: 48_200,
  totalSupply: 10n ** 27n,
  tokenDecimals: 18,
  volumeOkb: 10n ** 18n,
  volume24hUsd: 120,
  txns24h: { buys: 4, sells: 2 },
  address: "0x1111111111111111111111111111111111111111",
  metadataURI: "{}",
  ...over,
});

test("share cards stay off unless SHARE_CARDS is on", () => {
  assert.equal(shareCardsEnabled(undefined), false);
  assert.equal(shareCardsEnabled(""), false);
  assert.equal(shareCardsEnabled("off"), false);
  assert.equal(shareCardsEnabled("on"), true);
  assert.equal(shareCardsEnabled("ON"), true);
});

test("token share copy includes name, ticker, price and market cap", () => {
  const copy = tokenShareCopy(token());
  assert.equal(copy.name, "Blue Cat");
  assert.equal(copy.ticker, "BCAT");
  assert.match(copy.price, /^\$/);
  assert.equal(copy.marketCap, "$48.20K");
  assert.equal(copy.note, "");
  assert.match(copy.title, /Blue Cat \(\$BCAT\)/);
  assert.match(copy.description, /Price /);
  assert.match(copy.description, /Market cap \$48.20K/);
  assert.doesNotMatch(copy.description, /e[+-]?\d/i);
});

test("a token with no trades still gets a card and says so", () => {
  const fresh = token({ volumeOkb: 0n, volume24hUsd: 0, txns24h: { buys: 0, sells: 0 } });
  assert.equal(tokenHasTrades(fresh), false);
  const copy = tokenShareCopy(fresh);
  assert.equal(copy.note, "No trades yet");
  assert.match(copy.description, /No trades yet/);
  assert.equal(copy.marketCap, "$48.20K");
});

test("a generated token card keeps the unofficial-token brand warning", () => {
  const warning = { label: "Not an official OKPad token" as const };
  const flagged = tokenShareCopy({ ...token(), name: "OkPad", symbol: "OKP", brandWarning: warning });
  assert.equal(flagged.warning, "Not an official OKPad token");
  const ordinary = tokenShareCopy(token());
  assert.equal(ordinary.warning, "");
  const missing = tokenShareCopy(null, "0x1234567890abcdef1234567890abcdef12345678");
  assert.equal(missing.warning, "");
  assert.match(flagged.description, /Not an official OKPad token/);
  const view = read("lib/shareCardView.tsx");
  assert.match(view, /copy\.warning/);
  const draw = read("lib/shareCardDraw.tsx");
  assert.match(draw, /copy\.warning/);
  const route = read("app/api/og/token/[address]/route.tsx");
  assert.match(route, /warning\.label/);
  assert.match(route, /drawTokenShareCard/);
});

test("a token that should warn cannot get a share card without the warning", () => {
  const flagged = token({
    name: "Moon Cat",
    symbol: "MCAT",
    metadataURI: JSON.stringify({ telegram: "https://t.me/okpadfamily" }),
  });
  assert.equal(tokenShareCopy(flagged).warning, "Not an official OKPad token");
  assert.equal(tokenShareCopy({ ...flagged, brandWarning: { label: "" } }).warning, "Not an official OKPad token");
  assert.equal(tokenShareCopy({ ...flagged, brandWarning: { label: "   " } }).warning, "Not an official OKPad token");
  assert.equal(tokenShareCopy({ ...flagged, brandWarning: null }).warning, "Not an official OKPad token");
  assert.match(tokenShareCopy(flagged).description, /Not an official OKPad token/);
  assert.equal(tokenShareCopy(token()).warning, "");
  assert.throws(() => tokenShareCopy(token({ name: "Moon Cat", symbol: "MCAT", metadataURI: undefined })));
  const draw = read("lib/shareCardDraw.tsx");
  assert.match(draw, /tokenShareCopy/);
  assert.match(read("lib/shareCard.ts"), /okpadBrandWarning/);
});

test("a missing token or missing price falls back without inventing a market", () => {
  const missing = tokenShareCopy(null, "0x1234567890abcdef1234567890abcdef12345678");
  assert.equal(missing.price, "No price yet");
  assert.equal(missing.marketCap, "No market cap yet");
  const unread = tokenShareCopy(token({ priceUsd: 0, price: 0n, marketCap: 0n, marketCapUsd: 0, volumeOkb: 0n, volume24hUsd: 0, txns24h: { buys: 0, sells: 0 } }));
  assert.equal(unread.price, "No price yet");
  assert.equal(unread.marketCap, "No market cap yet");
});

test("home, launch and docs each have their own default card copy", () => {
  assert.match(siteShareCopy("home").title, /Launch and trade/);
  assert.match(siteShareCopy("launch").title, /Launch a token/);
  assert.equal(siteShareCopy("docs").title, "Docs");
  assert.equal(siteOgImageUrl("home", false), STATIC_OG_IMAGE);
  assert.equal(siteOgImageUrl("launch", true), "/api/og/site?page=launch");
  assert.equal(siteOgImageUrl("docs", true), "/api/og/site?page=docs");
  assert.equal(tokenOgImageUrl("0xabc", true), "/api/og/token/0xabc");
});

test("share metadata sets a large Twitter card and matching Open Graph tags", () => {
  const meta = shareMetadata({
    title: "Blue Cat ($BCAT) · Trade on OKPad",
    description: "Price $0.0123 · Market cap $48.2K · Trade $BCAT on OKPad.",
    url: "/token/0xabc",
    image: "/api/og/token/0xabc",
    alt: "Blue Cat",
  });
  assert.equal(meta.twitter.card, "summary_large_image");
  assert.equal(meta.openGraph.title, meta.twitter.title);
  assert.equal(meta.openGraph.description, meta.twitter.description);
  assert.deepEqual(meta.twitter.images, ["/api/og/token/0xabc"]);
  assert.equal(meta.openGraph.images[0]?.width, 1200);
  assert.equal(meta.openGraph.images[0]?.height, 630);
});

test("generated cards stay cached and the new drawings stay flat", () => {
  assert.match(TOKEN_CARD_CACHE, /s-maxage=60/);
  assert.match(SITE_CARD_CACHE, /s-maxage=3600/);
  const view = read("lib/shareCardView.tsx");
  assert.match(view, /Price/);
  assert.match(view, /Market cap/);
  assert.match(view, /APP_NAME/);
  assert.doesNotMatch(view, /borderRadius|rounded|LP Locked|status|pill/i);
  const tokenPage = read("app/token/[address]/page.tsx");
  assert.match(tokenPage, /summary_large_image/);
  assert.match(tokenPage, /tokenOgImageUrl/);
  assert.match(read("app/page.tsx"), /tab === "launch"/);
  assert.match(read("app/docs/layout.tsx"), /siteOgImageUrl\("docs"\)/);
  assert.match(read("app/api/og/site/route.tsx"), /drawSiteShareCard/);
});
