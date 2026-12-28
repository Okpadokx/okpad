#!/usr/bin/env node
/**
 * OKPad X Layer event indexer CLI.
 *
 *   okpad-indexer sync --once [--reset] [--state <path>] [--to-block <n>] [--quiet]
 *   okpad-indexer status [--state <path>]
 */
import { resolve } from "node:path";
import { loadConfig } from "./config.js";
import { RpcClient } from "./rpc.js";
import { loadState } from "./store.js";
import { syncOnce } from "./sync.js";

interface Args {
  command: string;
  once: boolean;
  reset: boolean;
  quiet: boolean;
  state?: string;
  toBlock?: bigint;
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { command: argv[0] ?? "help", once: false, reset: false, quiet: false };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--once") args.once = true;
    else if (arg === "--reset") args.reset = true;
    else if (arg === "--quiet") args.quiet = true;
    else if (arg === "--state") args.state = argv[++i];
    else if (arg === "--to-block") args.toBlock = BigInt(argv[++i] ?? "");
    else throw new Error("Unknown argument: " + arg);
  }
  return args;
}

const USAGE = [
  "Usage:",
  "  okpad-indexer sync --once [--reset] [--state <path>] [--to-block <n>] [--quiet]",
  "  okpad-indexer status [--state <path>]",
].join("\n");

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const config = loadConfig();
  if (args.state) config.statePath = args.state;
  config.statePath = resolve(config.statePath);

  if (args.command === "sync") {
    const client = new RpcClient({
      urls: config.rpcUrls,
      timeoutMs: config.requestTimeoutMs,
      maxRetries: config.maxRetries,
      log: args.quiet ? undefined : (m) => process.stderr.write(m + "\n"),
    });
    const { summary } = await syncOnce({
      config,
      client,
      reset: args.reset,
      toBlock: args.toBlock,
      log: args.quiet ? undefined : (m) => process.stderr.write(m + "\n"),
    });
    process.stdout.write(JSON.stringify({ ...summary, rpc: client.stats }, null, 2) + "\n");
    return 0;
  }

  if (args.command === "status") {
    const state = await loadState(config.statePath);
    if (!state) {
      process.stdout.write(JSON.stringify({ statePath: config.statePath, indexed: false }) + "\n");
      return 0;
    }
    process.stdout.write(
      JSON.stringify(
        {
          statePath: config.statePath,
          indexed: true,
          cursor: state.cursor,
          tokens: state.tokens.map((t) => ({ symbol: t.symbol, address: t.address })),
          stats: state.stats,
        },
        null,
        2,
      ) + "\n",
    );
    return 0;
  }

  process.stderr.write(USAGE + "\n");
  return args.command === "help" || args.command === "--help" ? 0 : 1;
}

const invokedDirectly = process.argv[1] !== undefined && /cli\.(js|ts)$/.test(process.argv[1]);
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write("indexer error: " + (error instanceof Error ? error.message : String(error)) + "\n");
      process.exitCode = 1;
    },
  );
}
