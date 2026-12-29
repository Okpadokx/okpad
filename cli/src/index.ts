#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import {
  CliError,
  cmdDividends,
  cmdFeeRouter,
  cmdLaunch,
  cmdQuotes,
  cmdToken,
  cmdTokens,
  cmdV2Validate,
  type CommandResult,
} from "./commands.js";
import { jsonStringify } from "./format.js";

export const VERSION = "0.1.0";

export const HELP = `okpad — developer CLI for the OKPad launchpad on X Layer Mainnet (chain 196)

Usage: okpad <command> [options]

Commands:
  quotes                       List quote pairs enabled on DirectLaunchFactory (live)
  tokens [--limit N]           List tokens launched through DirectLaunchFactory, newest first (live)
  token <address>              Inspect one token: pool, quote, LP lock, tax, dividends (live)
  fee-router                   Read FeeRouter splits, buyback reserve, and mainToken status (live)
  dividends <token>            Check HolderDividendFactory for a 100%-to-holders dividend pool (live)
  v2-validate --anti-snipe <off|3s|20s|60s> --buy-tax-bps <n> --sell-tax-bps <n> [--holder-dividends]
                               Validate a V2 launch config and show the anti-snipe decay curve (offline)
  launch --dry-run --name <n> --symbol <s> [options]
                               Build the exact unsigned launchQuoted calldata for DirectLaunchFactory

Global options:
  --json                       Print machine-readable JSON (supported by every command)
  --rpc <url>                  X Layer RPC URL (default: OKPAD_RPC_URL, then the public X Layer RPCs)
  -h, --help                   Show this help
  -v, --version                Show the CLI version

v2-validate options:
  --base-fee-pips <n>          Base LP fee in pips (default 3000)
  --launch-fee-pips <n>        LP fee at launch in pips (default 500000 when anti-snipe is on)
  --launch-token <address>     Launch token (default: placeholder, validation only)
  --quote <symbol|address>     Quote asset (default OKB)
  --tick-spacing <n>           Pool tick spacing (default 60)
  --sqrt-price-x96 <n>         Initial sqrt price (default 2^96)

launch options (dry-run only; the CLI never signs or broadcasts):
  --metadata-uri <uri>         Token metadata URI (default empty)
  --preset <0|1|2>             Starting market-cap preset (default 0)
  --salt <bytes32>             CREATE2 salt (default 0x00..00)
  --quote <symbol|address>     Quote asset (default OKB)
  --extra-tax-bps <n>          Extra tax, 0..500 bps (default 0)
  --fee-recipient <address>    Fee recipient (default: the creator)
  --min-tokens-out <wei>       Minimum tokens from the initial buy (default 0)
  --initial-okb-buy-wei <wei>  Initial buy in OKB wei, OKB quote only (default 0)
  --quote-buy-amount <units>   Initial buy in quote units, pulled from the creator (default 0)
  --creator <address>          Predict the token address and dividend pool for this creator (live read)
  --holder-dividends           Route fees to the token's dividend pool via the dividend factory
  --check-live                 Verify the quote is enabled on-chain and read the live launch fee
`;

const OPTIONS = {
  json: { type: "boolean" },
  rpc: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  limit: { type: "string" },
  "anti-snipe": { type: "string" },
  "buy-tax-bps": { type: "string" },
  "sell-tax-bps": { type: "string" },
  "holder-dividends": { type: "boolean" },
  "base-fee-pips": { type: "string" },
  "launch-fee-pips": { type: "string" },
  "launch-token": { type: "string" },
  quote: { type: "string" },
  "tick-spacing": { type: "string" },
  "sqrt-price-x96": { type: "string" },
  "dry-run": { type: "boolean" },
  name: { type: "string" },
  symbol: { type: "string" },
  "metadata-uri": { type: "string" },
  preset: { type: "string" },
  salt: { type: "string" },
  "extra-tax-bps": { type: "string" },
  "fee-recipient": { type: "string" },
  "min-tokens-out": { type: "string" },
  "initial-okb-buy-wei": { type: "string" },
  "quote-buy-amount": { type: "string" },
  creator: { type: "string" },
  "check-live": { type: "boolean" },
} as const;

const ALLOWED: Record<string, readonly string[]> = {
  quotes: [],
  tokens: ["limit"],
  token: [],
  "fee-router": [],
  dividends: [],
  "v2-validate": [
    "anti-snipe",
    "buy-tax-bps",
    "sell-tax-bps",
    "holder-dividends",
    "base-fee-pips",
    "launch-fee-pips",
    "launch-token",
    "quote",
    "tick-spacing",
    "sqrt-price-x96",
  ],
  launch: [
    "dry-run",
    "name",
    "symbol",
    "metadata-uri",
    "preset",
    "salt",
    "quote",
    "extra-tax-bps",
    "fee-recipient",
    "min-tokens-out",
    "initial-okb-buy-wei",
    "quote-buy-amount",
    "creator",
    "holder-dividends",
    "check-live",
  ],
};

const SECRET_FLAGS = /^(--)?(private[-_]?key|pk|mnemonic|secret|keystore)/i;

export interface RunOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export async function run(argv: readonly string[]): Promise<RunOutput> {
  const wantsJson = argv.includes("--json");
  const fail = (message: string, exitCode = 1): RunOutput =>
    wantsJson
      ? { stdout: jsonStringify({ ok: false, error: message }) + "\n", stderr: "", exitCode }
      : { stdout: "", stderr: `Error: ${message}\n`, exitCode };

  const secret = argv.find((a) => SECRET_FLAGS.test(a.split("=")[0] ?? ""));
  if (secret) return fail("This CLI never accepts private keys or signing secrets; launch is dry-run only.");

  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const flags = parsed.values as Record<string, string | boolean>;
  const positionals = parsed.positionals;

  if (flags.version) return { stdout: `${VERSION}\n`, stderr: "", exitCode: 0 };
  const command = positionals[0];
  if (flags.help || command === undefined || command === "help") {
    return { stdout: HELP, stderr: "", exitCode: command === undefined && !flags.help ? 1 : 0 };
  }
  const allowed = ALLOWED[command];
  if (!allowed) return fail(`Unknown command "${command}". Run \`okpad --help\` for usage.`);
  for (const key of Object.keys(flags)) {
    if (key === "json" || key === "rpc" || key === "help" || key === "version") continue;
    if (!allowed.includes(key)) return fail(`--${key} is not an option of \`okpad ${command}\``);
  }
  const rest = positionals.slice(1);
  const opts = { rpc: typeof flags.rpc === "string" ? flags.rpc : undefined };

  try {
    let result: CommandResult;
    switch (command) {
      case "quotes":
        if (rest.length) throw new CliError("okpad quotes takes no positional arguments");
        result = await cmdQuotes(opts);
        break;
      case "tokens":
        if (rest.length) throw new CliError("okpad tokens takes no positional arguments");
        result = await cmdTokens(flags, opts);
        break;
      case "token":
        if (rest.length !== 1) throw new CliError("Usage: okpad token <address> [--json]");
        result = await cmdToken(rest[0], opts);
        break;
      case "fee-router":
        if (rest.length) throw new CliError("okpad fee-router takes no positional arguments");
        result = await cmdFeeRouter(opts);
        break;
      case "dividends":
        if (rest.length !== 1) throw new CliError("Usage: okpad dividends <token> [--json]");
        result = await cmdDividends(rest[0], opts);
        break;
      case "v2-validate":
        if (rest.length) throw new CliError("okpad v2-validate takes no positional arguments");
        result = cmdV2Validate(flags);
        break;
      case "launch":
        if (rest.length) throw new CliError("okpad launch takes no positional arguments");
        result = await cmdLaunch(flags, opts);
        break;
      default:
        throw new CliError(`Unknown command "${command}"`);
    }
    const exitCode = result.exitCode ?? 0;
    if (flags.json) {
      const body =
        result.data !== null && typeof result.data === "object" && !Array.isArray(result.data)
          ? { ok: exitCode === 0, ...(result.data as Record<string, unknown>) }
          : { ok: exitCode === 0, result: result.data };
      return { stdout: jsonStringify(body) + "\n", stderr: "", exitCode };
    }
    return { stdout: result.text + "\n", stderr: "", exitCode };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return fail(message, err instanceof CliError ? err.exitCode : 1);
  }
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    // Resolve symlinks so the npm/npx bin shim (node_modules/.bin/okpad) still runs main.
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  run(process.argv.slice(2)).then((out) => {
    if (out.stdout) process.stdout.write(out.stdout);
    if (out.stderr) process.stderr.write(out.stderr);
    process.exitCode = out.exitCode;
  });
}
