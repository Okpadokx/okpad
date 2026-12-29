// Extended @okpad/cli tests: argument parsing, --help, address validation, formatting
// helpers, and read-only command execution against an in-process mock X Layer RPC
// (offline) plus an optional live X Layer 196 read. Nothing is signed or sent.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  decodeFunctionData,
  encodeFunctionResult,
  toFunctionSelector,
} from "viem";
import { QUOTE_ASSETS, XLAYER_MAINNET_ADDRESSES as A, directLaunchFactoryAbi, feeRouterAbi } from "@okpad/sdk";
import { run, HELP, VERSION } from "../dist/index.js";
import { fmtUnits, isoTime, jsonStringify, kv, shortAddr, table } from "../dist/format.js";
import { factoryQuoteAbi, rpcCandidates } from "../dist/chain.js";

// ---------------------------------------------------------------------------
// Mock read-only X Layer RPC
// ---------------------------------------------------------------------------

const SELECTORS = {
  allowedQuoteCount: toFunctionSelector("allowedQuoteCount()"),
  allowedQuotes: toFunctionSelector("allowedQuotes(uint256)"),
  quoteConfig: toFunctionSelector("quoteConfig(address)"),
};

const FEE_ROUTER_VALUES = {
  CREATOR_BPS: 7000n,
  TREASURY_BPS: 1000n,
  BUYBACK_BPS: 2000n,
  BPS_DENOMINATOR: 10000n,
  platformTreasury: A.PLATFORM_TREASURY,
  locker: A.LpLocker,
  taxRouter: A.TaxRouter,
  wiringLocked: true,
  taxRouterLocked: true,
  mainToken: "0x0000000000000000000000000000000000000000",
  mainTokenLocked: false,
  pendingBuybackOKB: 20n,
  totalFeesCollected: 100n,
  totalCreatorFeesAccrued: 70n,
  totalTreasuryFeesAccrued: 10n,
  totalOkbSpentOnBuybacks: 0n,
  totalMainTokenBurned: 0n,
  treasuryFees: 10n,
};

const mock = {
  chainId: 196,
  methods: [],
  writes: [],
  failAll: false,
};

function pad(hex) {
  return hex.replace(/^0x/, "").padStart(64, "0");
}

function handleCall(to, data) {
  const selector = data.slice(0, 10);
  const target = to.toLowerCase();
  if (target === A.DirectLaunchFactory.toLowerCase()) {
    if (selector === SELECTORS.allowedQuoteCount) {
      return encodeFunctionResult({ abi: directLaunchFactoryAbi, functionName: "allowedQuoteCount", result: BigInt(QUOTE_ASSETS.length) });
    }
    if (selector === SELECTORS.allowedQuotes) {
      const index = Number(BigInt("0x" + data.slice(10, 74)));
      return encodeFunctionResult({ abi: factoryQuoteAbi, functionName: "allowedQuotes", result: QUOTE_ASSETS[index].address });
    }
    if (selector === SELECTORS.quoteConfig) {
      const quote = QUOTE_ASSETS.find((q) => q.address.toLowerCase() === "0x" + data.slice(34, 74));
      return encodeFunctionResult({
        abi: factoryQuoteAbi,
        functionName: "quoteConfig",
        result: [true, quote.decimals, quote.presets[0].amount, quote.presets[1].amount, quote.presets[2].amount],
      });
    }
  }
  if (target === A.FeeRouter.toLowerCase()) {
    for (const [name, value] of Object.entries(FEE_ROUTER_VALUES)) {
      if (selector === toFunctionSelector(name + "()")) {
        return encodeFunctionResult({ abi: feeRouterAbi, functionName: name, result: value });
      }
    }
    if (selector === toFunctionSelector("pendingBuybackQuote(address)")) {
      return encodeFunctionResult({ abi: feeRouterAbi, functionName: "pendingBuybackQuote", result: 0n });
    }
  }
  void pad;
  throw new Error("mock: unexpected eth_call " + to + " " + selector);
}

function handleRpc(req) {
  mock.methods.push(req.method);
  const ok = (result) => ({ jsonrpc: "2.0", id: req.id, result });
  if (mock.failAll) return { jsonrpc: "2.0", id: req.id, error: { code: -32000, message: "mock down" } };
  switch (req.method) {
    case "eth_chainId":
      return ok("0x" + mock.chainId.toString(16));
    case "eth_blockNumber":
      return ok("0x4c07000");
    case "eth_call": {
      const call = req.params[0];
      try {
        return ok(handleCall(call.to, call.data));
      } catch (err) {
        return { jsonrpc: "2.0", id: req.id, error: { code: 3, message: err.message } };
      }
    }
    case "eth_sendTransaction":
    case "eth_sendRawTransaction":
      mock.writes.push(req.method);
      return { jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "writes are not allowed" } };
    default:
      return { jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "method not found: " + req.method } };
  }
}

let server;
let rpcUrl;

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body);
      const reply = Array.isArray(parsed) ? parsed.map(handleRpc) : handleRpc(parsed);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  rpcUrl = "http://127.0.0.1:" + server.address().port;
});

after(() => new Promise((resolve) => server.close(resolve)));

// ---------------------------------------------------------------------------
// Help, version, argument parsing
// ---------------------------------------------------------------------------

test("--help, -h and help print the same usage and exit 0", async () => {
  const a = await run(["--help"]);
  const b = await run(["-h"]);
  const c = await run(["help"]);
  for (const out of [a, b, c]) {
    assert.equal(out.exitCode, 0);
    assert.equal(out.stdout, HELP);
    assert.equal(out.stderr, "");
  }
  for (const cmd of ["quotes", "tokens", "token", "fee-router", "dividends", "v2-validate", "launch"]) {
    assert.ok(HELP.includes(cmd), "help lists " + cmd);
  }
  assert.match(HELP, /chain 196/);
});

test("no arguments prints help on stdout with exit 1", async () => {
  const out = await run([]);
  assert.equal(out.exitCode, 1);
  assert.equal(out.stdout, HELP);
});

test("--version and -v print the package version", async () => {
  for (const flag of ["--version", "-v"]) {
    const out = await run([flag]);
    assert.equal(out.exitCode, 0);
    assert.equal(out.stdout.trim(), VERSION);
  }
});

test("argument parsing: --flag=value form, unknown flags, and command-specific flags", async () => {
  const eq = await run(["v2-validate", "--anti-snipe=20s", "--buy-tax-bps=100", "--sell-tax-bps=200", "--json"]);
  assert.equal(eq.exitCode, 0, eq.stderr);
  assert.equal(JSON.parse(eq.stdout).input.antiSnipeMode, "Medium20s");

  const unknown = await run(["quotes", "--nope"]);
  assert.equal(unknown.exitCode, 1);
  assert.match(unknown.stderr, /nope|Unknown option/i);

  const wrongCmd = await run(["quotes", "--limit", "3"]);
  assert.equal(wrongCmd.exitCode, 1);
  assert.match(wrongCmd.stderr, /--limit is not an option of/);

  const extraPositional = await run(["fee-router", "extra", "--rpc", rpcUrl]);
  assert.equal(extraPositional.exitCode, 1);
  assert.match(extraPositional.stderr, /takes no positional arguments/);

  const missingValue = await run(["tokens", "--limit"]);
  assert.equal(missingValue.exitCode, 1);
});

test("argument parsing errors honour --json", async () => {
  const out = await run(["bogus", "--json"]);
  assert.equal(out.exitCode, 1);
  assert.equal(out.stderr, "");
  const body = JSON.parse(out.stdout);
  assert.equal(body.ok, false);
  assert.match(body.error, /Unknown command "bogus"/);
});

test("signing secrets are refused in every flag spelling", async () => {
  for (const flag of ["--private-key", "--private_key", "--pk", "--mnemonic", "--secret", "--keystore", "private-key"]) {
    const out = await run(["quotes", flag, "0x00"]);
    assert.equal(out.exitCode, 1, flag);
    assert.match(out.stderr, /never accepts private keys/);
  }
});

// ---------------------------------------------------------------------------
// Address validation (fails before any RPC call)
// ---------------------------------------------------------------------------

test("address validation rejects malformed addresses for token, dividends, and launch flags", async () => {
  const bad = ["0x123", "nope", "0x" + "g".repeat(40), "0x" + "1".repeat(41)];
  for (const value of bad) {
    const token = await run(["token", value, "--rpc", "http://127.0.0.1:9"]);
    assert.equal(token.exitCode, 1, "token " + value);
    assert.match(token.stderr, /20-byte address|Usage/);
    const div = await run(["dividends", value, "--rpc", "http://127.0.0.1:9"]);
    assert.equal(div.exitCode, 1, "dividends " + value);
  }
  const recipient = await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--fee-recipient", "0x123"]);
  assert.equal(recipient.exitCode, 1);
  assert.match(recipient.stderr, /--fee-recipient must be a 0x-prefixed 20-byte address/);

  const creator = await run(["launch", "--dry-run", "--name", "A", "--symbol", "A", "--creator", "xyz", "--holder-dividends"]);
  assert.equal(creator.exitCode, 1);
  assert.match(creator.stderr, /address/);

  const missing = await run(["token"]);
  assert.equal(missing.exitCode, 1);
  assert.match(missing.stderr, /Usage: okpad token <address>/);
});

test("tokens --limit rejects non-numeric and out-of-range values before RPC", async () => {
  for (const value of ["abc", "1.5"]) {
    const out = await run(["tokens", "--limit", value, "--rpc", "http://127.0.0.1:9"]);
    assert.equal(out.exitCode, 1, value);
    assert.doesNotMatch(out.stderr, /Could not reach/);
  }
});

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

test("formatting helpers: fmtUnits, shortAddr, isoTime, table, kv, jsonStringify", () => {
  assert.equal(fmtUnits(1234567890000000000000n, 18), "1,234.56789");
  assert.equal(fmtUnits(10n ** 18n, 18), "1");
  assert.equal(fmtUnits(0n, 18), "0");
  assert.equal(fmtUnits(1_234_567n, 6), "1.234567");
  assert.equal(fmtUnits(1_234_567_890n, 6, 2), "1,234.56");
  assert.equal(fmtUnits(1n, 18), "0");

  assert.equal(shortAddr(A.FeeRouter), A.FeeRouter.slice(0, 6) + "…" + A.FeeRouter.slice(-4));
  assert.equal(shortAddr("0x1234"), "0x1234");

  assert.equal(isoTime(0n), "1970-01-01T00:00:00Z");
  assert.equal(isoTime(1_767_225_600n), "2026-01-01T00:00:00Z");

  const t = table(["Name", "N"], [["a", "1"], ["bbb", "22"]]);
  assert.deepEqual(t.split("\n"), ["Name  N", "----  --", "a     1", "bbb   22"]);

  assert.equal(kv([["a", "1"], ["bbb", "2"]]), "a    1\nbbb  2");

  assert.equal(jsonStringify({ x: 5n, nested: [1n] }), '{\n  "x": "5",\n  "nested": [\n    "1"\n  ]\n}');
});

test("rpcCandidates: explicit URL wins; defaults include the public X Layer RPC", () => {
  assert.deepEqual(rpcCandidates("http://127.0.0.1:1"), ["http://127.0.0.1:1"]);
  const saved = process.env.OKPAD_RPC_URL;
  delete process.env.OKPAD_RPC_URL;
  try {
    assert.equal(rpcCandidates()[0], "https://rpc.xlayer.tech");
  } finally {
    if (saved !== undefined) process.env.OKPAD_RPC_URL = saved;
  }
});

// ---------------------------------------------------------------------------
// Read-only commands against the mock RPC (offline)
// ---------------------------------------------------------------------------

test("quotes reads all 29 quotes from the mock RPC using only read methods", async () => {
  mock.methods.length = 0;
  const out = await run(["quotes", "--json", "--rpc", rpcUrl]);
  assert.equal(out.exitCode, 0, out.stderr || out.stdout);
  const body = JSON.parse(out.stdout);
  assert.equal(body.ok, true);
  assert.equal(body.chainId, 196);
  assert.equal(body.allowedQuoteCount, "29");
  assert.equal(body.enabledCount, 29);
  assert.equal(body.quotes.length, 29);
  assert.equal(body.factory, A.DirectLaunchFactory);
  assert.deepEqual(
    body.quotes.map((q) => q.address.toLowerCase()),
    QUOTE_ASSETS.map((q) => q.address.toLowerCase()),
  );
  assert.ok(body.quotes.every((q) => q.inSdkRegistry && q.allowed));
  assert.ok(mock.methods.every((m) => ["eth_chainId", "eth_blockNumber", "eth_call"].includes(m)), mock.methods.join(","));
  assert.deepEqual(mock.writes, []);

  const text = await run(["quotes", "--rpc", rpcUrl]);
  assert.equal(text.exitCode, 0);
  assert.match(text.stdout, /allowedQuoteCount=29/);
  assert.match(text.stdout, /USDC/);
});

test("fee-router reads the mock FeeRouter split constants and status", async () => {
  const out = await run(["fee-router", "--json", "--rpc", rpcUrl]);
  assert.equal(out.exitCode, 0, out.stderr || out.stdout);
  const body = JSON.parse(out.stdout);
  assert.equal(body.ok, true);
  const flat = JSON.stringify(body).toLowerCase();
  assert.ok(flat.includes(A.PLATFORM_TREASURY.toLowerCase()));
  assert.ok(flat.includes(A.LpLocker.toLowerCase()));
  assert.deepEqual(mock.writes, []);
});

test("CLI refuses an RPC on the wrong chain id", async () => {
  mock.chainId = 1;
  try {
    const out = await run(["quotes", "--json", "--rpc", rpcUrl]);
    assert.equal(out.exitCode, 1);
    assert.match(out.stdout, /chainId 1, expected 196/);
  } finally {
    mock.chainId = 196;
  }
});

test("CLI reports an unreachable RPC without crashing", async () => {
  const out = await run(["quotes", "--rpc", "http://127.0.0.1:9"]);
  assert.equal(out.exitCode, 1);
  assert.match(out.stderr, /Could not reach an X Layer Mainnet \(196\) RPC/);
});

// ---------------------------------------------------------------------------
// Optional live read (OKPAD_CLI_LIVE=1), resilient to RPC hiccups
// ---------------------------------------------------------------------------

test("live X Layer 196: okpad quotes and fee-router (read-only, optional)", async (t) => {
  if (process.env.OKPAD_CLI_LIVE !== "1") {
    t.skip("set OKPAD_CLI_LIVE=1 to run live CLI reads");
    return;
  }
  const quotes = await run(["quotes", "--json"]);
  if (quotes.exitCode !== 0 && /Could not reach/.test(quotes.stdout + quotes.stderr)) {
    t.skip("X Layer RPC unreachable");
    return;
  }
  assert.equal(quotes.exitCode, 0, quotes.stdout + quotes.stderr);
  const body = JSON.parse(quotes.stdout);
  assert.equal(body.chainId, 196);
  assert.equal(body.allowedQuoteCount, "29");

  const fees = await run(["fee-router", "--json"]);
  assert.equal(fees.exitCode, 0, fees.stdout + fees.stderr);
  assert.equal(JSON.parse(fees.stdout).chainId, 196);
});
