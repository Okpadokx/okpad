import { APP_GITHUB_URL } from "./config.ts";

/**
 * What /build says about the developer packages. lib/__tests__/buildPage.test.ts type-checks the
 * TypeScript samples against the packages in this repository, and checks every command, flag, tool,
 * file and function named here, so a rename in a package fails the tests instead of the reader.
 */
export type Sample = { title: string; language: "TypeScript" | "bash" | "JSON"; code: string };

export type Tool = {
  id: string;
  name: string;
  folder: string;
  what: string;
  sample: Sample;
  /** Path in the repository, linked on GitHub. */
  docs: string;
};

const RAW_URL = APP_GITHUB_URL.replace("https://github.com/", "https://raw.githubusercontent.com/") + "/main/";

export const docsUrl = (path: string) => APP_GITHUB_URL + "/blob/main/" + path;

export const INSTALL_SAMPLE: Sample = {
  title: "Get the code and build it",
  language: "bash",
  code: `git clone ${APP_GITHUB_URL}.git
cd ${APP_GITHUB_URL.split("/").pop()}

# The SDK comes first, because the others use it
cd sdk && npm ci && npm run build

# Then whichever you need: cli, mcp or indexer
cd ../cli && npm ci && npm run build && npm link

# To use a package in your own project, install it by its path
npm install /path/to/okpad/sdk`,
};

export const TOOLS: readonly Tool[] = [
  {
    id: "sdk",
    name: "TypeScript SDK",
    folder: "sdk",
    what: "Reads the launchpad and prepares launches, trades and claims as unsigned transactions, with the contract addresses built in.",
    docs: "sdk/README.md",
    sample: {
      title: "Prepare a launch priced in USDC",
      language: "TypeScript",
      code: `import {
  createOkpadPublicClient,
  encodeLaunchQuotedCall,
  getProtocolSnapshot,
  quoteBySymbol,
} from "@okpad/sdk";

const state = await getProtocolSnapshot(createOkpadPublicClient());
const usdc = quoteBySymbol("USDC");
if (!usdc) throw new Error("USDC is not a pair");

// Unsigned. The launcher's own wallet signs and sends it.
const tx = encodeLaunchQuotedCall({
  name: "My Coin",
  symbol: "MYCOIN",
  metadataURI: "",
  preset: 0,
  salt: \`0x\${"01".repeat(32)}\`, // any 32 bytes
  quote: usdc.address,
  launchFeeWei: state.launchFeeOKB,
});
console.log(tx.to, tx.value, tx.data);`,
    },
  },
  {
    id: "cli",
    name: "Command line tool",
    folder: "cli",
    what: "Looks up coins, pairs, fees and payouts from a terminal, and prints a launch without sending it.",
    docs: "cli/README.md",
    sample: {
      title: "Look around, then rehearse a launch",
      language: "bash",
      code: `okpad tokens --limit 5
okpad quotes --json

# Prints the transaction. It cannot sign or send one.
okpad launch --dry-run --name "My Coin" --symbol MYCOIN \\
  --quote USDC --preset 0`,
    },
  },
  {
    id: "mcp",
    name: "MCP server for AI agents",
    folder: "mcp",
    what: "Gives an AI agent tools to read OKPad and prepare launches. It holds no keys, so a person or wallet still has to sign.",
    docs: "mcp/README.md",
    sample: {
      title: "Add it to your agent's MCP settings",
      language: "JSON",
      code: `{
  "mcpServers": {
    "okpad": {
      "command": "node",
      "args": ["/path/to/okpad/mcp/dist/index.js"]
    }
  }
}`,
    },
  },
  {
    id: "indexer",
    name: "Event indexer",
    folder: "indexer",
    what: "Saves every launch, fee and taxed trade the contracts record to one JSON file, and picks up where it stopped.",
    docs: "indexer/README.md",
    sample: {
      title: "List every launch",
      language: "TypeScript",
      code: `import { loadState } from "@okpad/indexer";

// "npm run sync:once" in the indexer folder writes this file
const state = await loadState("okpad/indexer/data/state.json");

for (const event of state?.events ?? []) {
  if (event.eventName !== "TokenLaunched") continue;
  console.log(event.blockNumber, event.args.symbol, event.args.token);
}`,
    },
  },
  {
    id: "examples",
    name: "Example scripts",
    folder: "examples",
    what: "Three short scripts to copy from: list coins and pairs, rehearse a launch, and read the fee split. None of them needs a key.",
    docs: "examples/README.md",
    sample: {
      title: "Run them after building the SDK",
      language: "bash",
      code: `cd examples && npm install

node 01-list-tokens-and-quotes.mjs
node 02-prepare-launch-calldata.mjs
node 03-read-fee-router.mjs`,
    },
  },
  {
    id: "tokenlists",
    name: "Pair list",
    folder: "tokenlists",
    what: "Every coin you can pair with, as a file in the standard token list format that many wallets and exchanges read.",
    docs: "tokenlists/xlayer-196.tokenlist.json",
    sample: {
      title: "Load the stablecoin pairs",
      language: "TypeScript",
      code: `const url =
  "${RAW_URL}" +
  "tokenlists/xlayer-196.tokenlist.json";

type Pair = { symbol: string; address: string; tags: string[] };
const response = await fetch(url);
const { tokens } = (await response.json()) as { tokens: Pair[] };

const stable = tokens.filter((pair) => pair.tags.includes("stablecoin"));
console.log(stable.map((pair) => pair.symbol));`,
    },
  },
];

/** Where a call comes from. "wallet" and "outside" calls are not part of this repository. */
export type CallSource = "SDK" | "Indexer" | "MCP" | "Web API" | "Wallet" | "Telegram" | "Uniswap" | "viem";

export type Idea = {
  title: string;
  what: string;
  calls: readonly { source: CallSource; call: string; does: string }[];
  /** The thing people get wrong. */
  watch: string;
};

export const IDEAS: readonly Idea[] = [
  {
    title: "Telegram alert bot",
    what: "Posts in a chat when a coin launches, or when a big trade goes through.",
    calls: [
      { source: "Indexer", call: "syncOnce", does: "fetches what happened since the last run" },
      { source: "Indexer", call: "TokenLaunched", does: "is the event that carries the name, ticker and pool" },
      { source: "SDK", call: "getLivePoolRecentTrades", does: "lists a pool's latest trades in dollars" },
      { source: "Telegram", call: "sendMessage", does: "posts the alert" },
    ],
    watch: "Anyone can pick any name. Show the coin's address in every alert.",
  },
  {
    title: "Portfolio view",
    what: "Shows the OKPad coins a wallet holds, and any holder payouts waiting for it.",
    calls: [
      { source: "Web API", call: "GET /api/snapshot", does: "lists the coins with their pairs and prices" },
      { source: "viem", call: "multicall", does: "reads the wallet's balance of each coin" },
      { source: "SDK", call: "getDividendPoolForToken", does: "finds the payout contract, if a coin has one" },
      { source: "SDK", call: "getPendingDividends", does: "reads what the wallet can still claim" },
    ],
    watch: "A failed read is not a zero balance. Say when a number could not be loaded.",
  },
  {
    title: "Agent that launches a coin",
    what: "Takes a chat from an idea to a launch that is ready to sign.",
    calls: [
      { source: "MCP", call: "okpad_list_quotes", does: "offers the pairs to choose from" },
      { source: "MCP", call: "okpad_build_launch_tx", does: "checks the settings and returns the transaction" },
      { source: "Wallet", call: "Approval", does: "is where the person checks the transaction and signs it" },
      { source: "MCP", call: "okpad_get_token", does: "confirms the coin is live and its liquidity is locked" },
    ],
    watch: "A launch can't be undone. Have a person read the settings before signing.",
  },
  {
    title: "Embedded buy button",
    what: "Lets visitors buy an OKB-paired coin without leaving your site.",
    calls: [
      { source: "SDK", call: "suiteForToken", does: "finds the contracts the coin was launched on" },
      { source: "Uniswap", call: "quoteExactInputSingle", does: "estimates how many coins the buyer gets" },
      { source: "SDK", call: "encodeBuyWithOkbCall", does: "prepares the buy, with the fewest coins to accept" },
      { source: "Wallet", call: "Approval", does: "is where the visitor checks the buy and signs it" },
    ],
    watch: "Always set that minimum. If it is left at zero, the buyer accepts any price.",
  },
];

