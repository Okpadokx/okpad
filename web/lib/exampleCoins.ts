import { LAUNCH_SETUPS, LAUNCH_SETUP_TITLES, setupAvailable, type LaunchSettings, type LaunchSetupId } from "./launchSetup.ts";
import { QUOTE_ASSETS, TAX_PRESETS } from "./quotes.ts";

/**
 * Made-up coins for /build. They were never launched, so they have no address, price, holders or
 * trades, and nothing outside that page may read this file. A test checks both.
 */
export type ExampleCoin = {
  setup: LaunchSetupId;
  name: string;
  symbol: string;
  /** One sentence on who the setup suits. */
  suits: string;
};

export const EXAMPLE_COINS: readonly ExampleCoin[] = [
  { setup: "community", name: "Night Ferry", symbol: "FERRY", suits: "Suits a group, a joke or an idea that wants a coin with nothing extra to explain." },
  { setup: "holders", name: "Rain Barrel", symbol: "BARREL", suits: "Suits a community that wants the creator's share of fees to go to the people who hold the coin." },
  { setup: "stablecoin", name: "Corner Cafe", symbol: "CAFE", suits: "Suits a coin for people who think in dollars, because the price is quoted in USDC." },
  { setup: "wrapped-stock", name: "Opening Bell", symbol: "BELL", suits: "Suits a stock market community that wants its coin priced against a wrapped stock." },
  { setup: "creator", name: "Side B", symbol: "SIDEB", suits: "Suits a musician, streamer or team that launches from one wallet and collects fees in another." },
  { setup: "tax", name: "Trail Crew", symbol: "TRAIL", suits: "Suits a project with running costs that needs more from each trade than the pool fee gives." },
];

/** Examples for setups the launch form can offer right now. */
export function availableExamples(): ExampleCoin[] {
  return EXAMPLE_COINS.filter((coin) => setupAvailable(coin.setup));
}

const FEES_GO_TO: Record<LaunchSettings["feeTarget"], string> = {
  self: "The wallet that launches",
  other: "Another wallet you choose",
  holders: "Everyone who holds the coin",
  burn: "Buying the coin back and burning it",
};

const PAIR_KIND = { blue: "", stables: ", a stablecoin", equities: ", a wrapped stock", coins: ", an OKPad coin" } as const;

/** The settings behind a setup in the launch form's own words, read from the same data the form uses. */
export function setupRows(id: LaunchSetupId): { term: string; value: string }[] {
  const settings: LaunchSettings = LAUNCH_SETUPS[id];
  const quote = QUOTE_ASSETS.find((item) => item.id === settings.quoteId);
  const preset = quote?.presets.find((item) => item.id === settings.preset);
  const tax = TAX_PRESETS.find((item) => item.bps === settings.taxBps);
  if (!quote || !preset || !tax) throw new Error("Unknown launch setting in " + id);
  return [
    { term: "Pair", value: quote.symbol + PAIR_KIND[quote.group] },
    // The label may end with a rough dollar figure, which goes out of date.
    { term: "Starting market cap", value: preset.label.split(" · ")[0]! },
    { term: "Creator fees go to", value: FEES_GO_TO[settings.feeTarget] },
    { term: "Extra tax", value: tax.bps === 0 ? "None" : tax.label + " on trades through OKPad" },
  ];
}

export { LAUNCH_SETUP_TITLES };
