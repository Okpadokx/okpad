/** The token page must keep the full market cap and token price on a 390px phone. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", {
  parentURL: import.meta.url,
  data: { mocks: {} },
});

const { TokenHero } = (await import("../../components/token/TokenHero.tsx")) as unknown as { TokenHero: (p: object) => unknown };
const { tokenFromJson } = await import("../snapshotCodec.ts");

const token = tokenFromJson({
  address: "0xd435e90B35F2fBc04bf3b075830Ed6A2530C4a03",
  pool: "0x0000000000000000000000000000000000000001",
  name: "Ok cat",
  symbol: "Okcat",
  metadataURI: "",
  creator: "0x0000000000000000000000000000000000000009",
  feeRecipient: "0x0000000000000000000000000000000000000009",
  factory: "0x025FF92EA4aB5d33949B8C6afA0E162Bcf2E1CAe",
  createdAt: "1",
  positionId: "1",
  lpNftTokenId: "1",
  startingMcOkb: "0",
  startingMc: "100",
  totalSupply: "1",
  price: "1",
  marketCap: "100",
  volumeOkb: "0",
  liquidity: "0",
  poolQuoteBalance: "0",
  quote: "0xe538905cf8410324e03A5A23C1c177a474D59b2b",
  quoteSymbol: "OKB",
  quoteDecimals: 18,
  tokenDecimals: 18,
  extraTaxBps: 0,
  tokenIsToken0: true,
  quoteUsd: "50",
  priceUsd: "0.000002932394423563",
  marketCapUsd: "2932.394423562783",
  volume24hUsd: "0",
  priceChange24hPct: 0.44,
  txns24h: { buys: 0, sells: 0 },
} as never);

const clipped = /\btruncate\b|\bwhitespace-nowrap\b|\btext-ellipsis\b/;

test("the token page keeps the full market cap and token price", () => {
  const view = render(TokenHero, {
    token,
    meta: null,
    chainKey: "mainnet",
    change24h: 0.44,
    watched: false,
    onToggleWatch() {},
    onShare() {},
    xShareUrl: "https://okpad.family",
    onTrade() {},
  });
  const shown = text(view.tree);
  assert.match(shown, /\$2\.93K/);
  assert.match(shown, /\$0\.0₅293/);
  assert.match(shown, /per token/);
  const cap = elements(view.tree).find((node) => node.props["data-testid"] === "token-market-cap");
  assert.ok(cap, "the market cap is rendered");
  assert.doesNotMatch(String(cap.props.className ?? ""), clipped, "the market cap must not clip with an ellipsis");
  assert.match(String(cap.props.className ?? ""), /\bflex-wrap\b/);
  const price = elements(view.tree).find((node) => node.type === "p" && text(node).includes("per token"));
  assert.ok(price, "the token price line is rendered");
  assert.doesNotMatch(String(price.props.className ?? ""), clipped, "the token price must not clip with an ellipsis");
  assert.match(String(price.props.className ?? ""), /\bflex-wrap\b/);
  view.unmount();
});
