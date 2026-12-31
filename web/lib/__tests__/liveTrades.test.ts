/** The line of latest trades under the home header. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks: {} } });
const { LiveTrades } = await import("../../components/home/LiveTrades.tsx" as string);
const { CHAINS } = await import("../chains.ts");
const { HIDDEN_EXPLORE_TOKENS, visibleExploreTape, visibleExploreTokens } = await import("../config.ts");

const read = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const address = (n: number) => "0x" + n.toString(16).padStart(40, "0");
const token = (n: number, over: object = {}) => ({ address: address(n), name: "Coin " + n, symbol: "C" + n, metadataURI: "", quoteSymbol: "OKB", quoteDecimals: 18, ...over });
const trade = (n: number, over: object = {}) => ({ kind: "buy", token: address(n), trader: address(77), okb: 5n * 10n ** 17n, tokens: BigInt(n), txHash: "0x" + String(n).padStart(64, "0"), blockNumber: BigInt(n), ...over });
const line = (view: { tree: unknown }) => elements(view.tree).find((node) => node.type === "ul");

test("each trade says who, what and how much, and links to the coin", (t) => {
  const view = render(LiveTrades, { trades: [trade(1), trade(2, { kind: "sell", trader: CHAINS.mainnet.swapRouter02 })], tokens: [token(1), token(2)] });
  t.after(view.unmount);
  const links = elements(view.tree).filter((node) => node.props.href);
  assert.deepEqual(links.map((node) => node.props.href), ["/token/" + address(1), "/token/" + address(2)]);
  assert.equal(text(links[0]), "0x0000...004d bought C1 for 0.5 OKB");
  // The pool names the router for a sale, so nobody is named.
  assert.equal(text(links[1]), "sold C2 for 0.5 OKB");
});

test("without trades there is no text, and the height stays the same", (t) => {
  const view = render(LiveTrades, { trades: [], tokens: [token(1)] });
  t.after(view.unmount);
  assert.equal(text(view.tree), "");
  assert.equal(line(view), undefined);
  const box = (view.tree as { props: { className: string } }).props.className;
  assert.match(box, /\bh-7\b/);
  view.update({ trades: [trade(1)], tokens: [token(1)] });
  assert.equal((view.tree as { props: { className: string } }).props.className, box);
});

test("hidden and fake coins never appear", (t) => {
  const hidden = [...HIDDEN_EXPLORE_TOKENS][0]!;
  const all = [token(1), token(2, { name: "OKPad", symbol: "OKPAD" }), token(3, { address: hidden })];
  const trades = [trade(1), trade(2), trade(3, { token: hidden }), trade(4)];
  const view = render(LiveTrades, { trades: visibleExploreTape(trades as never, all as never), tokens: visibleExploreTokens(all as never) });
  t.after(view.unmount);
  assert.equal(elements(view.tree).filter((node) => node.props.href).length, 1);
  // The home page passes exactly these two lists.
  const app = read("components/LaunchApp.tsx");
  assert.match(app, /tape=\{exploreTape\}/);
  assert.match(app, /tokens=\{exploreTokens\}/);
});

test("the line holds still while it is pointed at or tabbed through, but a hidden coin still leaves", (t) => {
  const first = { trades: [trade(1), trade(2)], tokens: [token(1), token(2), token(3)] };
  const count = () => elements(view.tree).filter((node) => node.props.href).map((node) => node.props.href);
  const view = render(LiveTrades, first);
  t.after(view.unmount);
  for (const [stop, go] of [["onMouseEnter", "onMouseLeave"], ["onFocus", "onBlur"]] as const) {
    view.update(first);
    (line(view)!.props[stop] as () => void)();
    view.update({ ...first, trades: [trade(3), trade(1), trade(2)] });
    assert.deepEqual(count(), ["/token/" + address(1), "/token/" + address(2)], stop);
    view.update({ trades: [trade(3), trade(1), trade(2)], tokens: [token(1), token(3)] });
    assert.deepEqual(count(), ["/token/" + address(1)], "hidden meanwhile");
    (line(view)!.props[go] as () => void)();
    view.update({ ...first, trades: [trade(3), trade(1), trade(2)] });
    assert.equal(count()[0], "/token/" + address(3), go);
  }
});

test("the line asks the network for nothing, and its fade stops with reduced motion", () => {
  assert.doesNotMatch(read("components/home/LiveTrades.tsx"), /fetch\(|readTradeTape|setInterval|Connecting/);
  const css = read("app/globals.css");
  assert.match(css.slice(css.lastIndexOf("prefers-reduced-motion")), /\*,[\s\S]*animation-duration: 0\.01ms !important/);
  assert.doesNotMatch(css, /live-trade-in[^;]*infinite/);
});
