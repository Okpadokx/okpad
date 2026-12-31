import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { IDEAS, INSTALL_SAMPLE, TOOLS } from "../buildGuide.ts";
import { EXAMPLE_COINS, setupRows } from "../exampleCoins.ts";
import { EMPTY_LAUNCH_FORM, reviveLaunchForm, type LaunchForm } from "../launchForm.ts";
import { LAUNCH_SETUPS, applyLaunchSetup, launchSetupHref, setupFromSearch, withoutSetup, type LaunchSetupId } from "../launchSetup.ts";

const WEB = fileURLToPath(new URL("../../", import.meta.url));
const ROOT = path.resolve(WEB, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const ids = Object.keys(LAUNCH_SETUPS) as LaunchSetupId[];
const sampleOf = (id: string) => TOOLS.find((tool) => tool.id === id)!.sample.code;

function sources(dir: string): string[] {
  return readdirSync(path.join(WEB, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sources(file);
    return /\.tsx?$/.test(entry.name) ? [file] : [];
  });
}

/* The setup parameter --------------------------------------------------------------------------- */

test("each example's link opens the launch tab with its own setup", () => {
  for (const id of ids) {
    const url = new URL(launchSetupHref(id), "https://okpad.family");
    assert.equal(url.pathname, "/");
    assert.equal(url.searchParams.get("tab"), "launch");
    assert.equal(setupFromSearch(url.search), id);
  }
});

test("bad setup values are ignored", () => {
  const bad = ["", "?", "?setup=", "?setup=nope", "?setup=HOLDERS", "?setup=holders%20", "?setup=__proto__", "?setup=constructor", "?setup=toString",
    "?setup[]=holders", "?setup=holders&setup=tax", "?setup=%7B%22taxBps%22%3A500%7D", "?setup=" + "a".repeat(5000), "?taxBps=500&feeRecipient=0x1&name=Fake", "?setup=%E0%A4%A"];
  for (const search of bad) assert.equal(setupFromSearch(search), null, search.slice(0, 60));
});

test("every setup is one the launch form accepts as it is", () => {
  for (const id of ids) {
    const form = applyLaunchSetup(EMPTY_LAUNCH_FORM, id);
    assert.deepEqual(reviveLaunchForm(form), form, id);
  }
});

test("a setup fills in only the pair, starting market cap, fees and tax", () => {
  for (const id of ids) {
    const form = applyLaunchSetup(EMPTY_LAUNCH_FORM, id);
    const { quoteId, preset, feeTarget, taxBps, ...rest } = form;
    const { quoteId: q, preset: p, feeTarget: f, taxBps: t, ...empty } = EMPTY_LAUNCH_FORM;
    assert.deepEqual(rest, empty, id);
    assert.deepEqual({ quoteId, preset, feeTarget, taxBps }, LAUNCH_SETUPS[id]);
  }
});

test("a setup keeps what someone typed, but not an old fee wallet or an amount in another coin", () => {
  const draft: LaunchForm = { ...EMPTY_LAUNCH_FORM, name: "Mine", symbol: "MINE", image: "/i/abc", website: "https://example.com", devBuy: "0.5", feeRecipient: "0xabc", feeTarget: "self" };
  const same = applyLaunchSetup(draft, "tax");
  assert.deepEqual([same.name, same.symbol, same.image, same.website, same.devBuy], ["Mine", "MINE", "/i/abc", "https://example.com", "0.5"]);
  assert.equal(applyLaunchSetup(draft, "stablecoin").devBuy, "");
  assert.equal(applyLaunchSetup(draft, "creator").feeRecipient, "");
  assert.equal(applyLaunchSetup({ ...draft, feeTarget: "other" }, "creator").feeRecipient, "0xabc");
});

test("the setup leaves the address and the rest of it stays", () => {
  assert.equal(withoutSetup("https://okpad.family/?tab=launch&setup=tax#x"), "/?tab=launch#x");
});

test("the form reads the setup once, saves it, and never submits because of it", () => {
  const hook = read("web/components/launch/useLaunchForm.ts");
  assert.match(hook, /BUILD_PAGE_ENABLED \? setupFromSearch\(window\.location\.search\) : null/);
  assert.match(hook, /history\.replaceState\([^\n]+withoutSetup/);
  assert.doesNotMatch(read("web/lib/launchSetup.ts") + read("web/components/launch/SetupNotice.tsx"), /submit|sendTransaction|writeContract/i);
});

/* The examples ---------------------------------------------------------------------------------- */

test("every example card says Example and shows its settings", () => {
  const card = read("web/components/build/ExampleCard.tsx");
  assert.match(card, /data-testid="example-label"[^>]*>\s*\{tx\("Example"\)\}\s*</);
  assert.equal(EXAMPLE_COINS.length, 6);
  assert.deepEqual(EXAMPLE_COINS.map((coin) => coin.setup).sort(), [...ids].sort());
  for (const id of ids) assert.deepEqual(setupRows(id).map((row) => row.term), ["Pair", "Starting market cap", "Creator fees go to", "Extra tax"]);
});

test("examples carry no market data and no address", () => {
  for (const coin of EXAMPLE_COINS) assert.deepEqual(Object.keys(coin).sort(), ["name", "setup", "suits", "symbol"]);
  assert.doesNotMatch(read("web/lib/exampleCoins.ts"), /0x[0-9a-f]{4}/i);
});

test("only the Build page reads the examples, so no list, search, chart or sitemap can show one", () => {
  const users = ["app", "components", "lib"].flatMap(sources).filter((file) => /exampleCoins/.test(read("web/" + file)));
  assert.deepEqual(users.sort(), ["app/build/page.tsx", "components/build/ExampleCard.tsx"]);
  const sitemap = read("web/app/sitemap.ts") + read("tokenlists/xlayer-196.tokenlist.json");
  for (const coin of EXAMPLE_COINS) assert.ok(!sitemap.includes(coin.name) && !sitemap.includes(`"${coin.symbol}"`), coin.name);
});

test("the page and every link to it are off until a build turns them on", () => {
  assert.match(read("web/app/build/page.tsx"), /if \(!BUILD_PAGE_ENABLED\) notFound\(\)/);
  for (const file of ["app/sitemap.ts", "components/SiteFooter.tsx", "components/home/LaunchSteps.tsx", "app/docs/page.tsx"]) {
    const text = read("web/" + file);
    assert.match(text, /BUILD_PAGE_ENABLED \?[\s\S]{0,320}\/build"/, file);
  }
});

/* The developer half ---------------------------------------------------------------------------- */

test("every TypeScript sample compiles against the packages in this repository", () => {
  const dir = path.join(WEB, "__samples__");
  const files = new Map(TOOLS.filter((tool) => tool.sample.language === "TypeScript").map((tool) => [path.join(dir, tool.id + ".ts"), tool.sample.code + "\nexport {};\n"]));
  assert.equal(files.size, 3);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
    types: ["node"],
    typeRoots: [path.join(WEB, "node_modules/@types")],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    baseUrl: WEB,
    paths: { "@okpad/sdk": ["../sdk/src/index.ts"], "@okpad/indexer": ["../indexer/src/index.ts"], viem: ["./node_modules/viem"] },
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (name) => files.has(name) || fileExists.call(host, name);
  host.readFile = (name) => files.get(name) ?? readFile.call(host, name);
  host.getSourceFile = (name, target, ...rest) => (files.has(name) ? ts.createSourceFile(name, files.get(name)!, target) : getSourceFile.call(host, name, target, ...rest));
  const program = ts.createProgram([...files.keys()], options, host);
  const problems = [...files.keys()].flatMap((name) => {
    const source = program.getSourceFile(name)!;
    return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
  });
  assert.deepEqual(problems.map((item) => path.basename(item.file?.fileName ?? "") + ": " + ts.flattenDiagnosticMessageText(item.messageText, " ")), []);
});

test("every command, flag, script and file in the shell samples exists", () => {
  const cli = read("cli/src/index.ts") + read("cli/src/commands.ts");
  const commands = [...sampleOf("cli").matchAll(/^okpad ([\w-]+)/gm)].map((m) => m[1]);
  assert.deepEqual(commands, ["tokens", "quotes", "launch"]);
  for (const name of commands) assert.ok(cli.includes(`case "${name}":`), name);
  for (const [, flag] of sampleOf("cli").matchAll(/--([\w-]+)/g)) assert.match(cli, new RegExp(`["'\`-]${flag}\\b`), flag);
  for (const [file] of sampleOf("examples").matchAll(/[\w-]+\.mjs/g)) assert.ok(existsSync(path.join(ROOT, "examples", file)), file);
  for (const [, folder] of INSTALL_SAMPLE.code.matchAll(/^cd (?:\.\.\/)?(\w+) && npm ci/gm)) {
    assert.ok(JSON.parse(read(folder + "/package.json")).scripts.build, folder);
    assert.ok(existsSync(path.join(ROOT, folder!, "package-lock.json")), folder);
  }
  assert.ok(JSON.parse(read("indexer/package.json")).scripts["sync:once"]);
});

test("the MCP settings are valid and start the file the package builds", () => {
  const { command, args } = JSON.parse(sampleOf("mcp")).mcpServers.okpad;
  assert.equal(command, "node");
  assert.equal(args[0].replace("/path/to/okpad/mcp/", "./"), JSON.parse(read("mcp/package.json")).main);
});

test("every call in the project ideas exists, and every GitHub link points at a file", () => {
  const sdk = sources("../sdk/src").map((file) => read("web/" + file)).join("\n");
  const indexer = sources("../indexer/src").map((file) => read("web/" + file)).join("\n");
  const inRepo: Record<string, (call: string) => boolean> = {
    SDK: (call) => new RegExp(`export (async )?function ${call}\\(`).test(sdk),
    Indexer: (call) => new RegExp(`(export async function|event) ${call}\\(`).test(indexer),
    MCP: (call) => read("mcp/src/tools.ts").includes(`name: "${call}"`),
    "Web API": (call) => read("docs/openapi.yaml").includes(call.replace("GET ", "  ") + ":"),
  };
  for (const { source, call } of IDEAS.flatMap((idea) => idea.calls)) if (inRepo[source]) assert.ok(inRepo[source]!(call), source + " " + call);
  for (const tool of TOOLS) assert.ok(existsSync(path.join(ROOT, tool.docs)), tool.docs);
  for (const file of ["docs/integrate.md", "SECURITY.md"]) assert.ok(existsSync(path.join(ROOT, file)), file);
});

test("contract addresses are not typed into the page or its data", () => {
  for (const file of ["app/build/page.tsx", "lib/buildGuide.ts", "lib/launchSetup.ts", "components/build/ExampleCard.tsx"]) {
    assert.doesNotMatch(read("web/" + file), /0x[0-9a-f]{40}/i, file);
  }
});

test("the page text keeps to the house style", () => {
  const page = read("web/app/build/page.tsx") + read("web/lib/buildGuide.ts") + read("web/lib/exampleCoins.ts") + read("web/components/launch/SetupNotice.tsx");
  assert.doesNotMatch(page, /—|–|\b(earn|invest|guaranteed|safe|safely)\b/i);
});

test("the share picture is there at the size the page says", () => {
  const jpg = readFileSync(path.join(WEB, "public/og-build.jpg"));
  let at = 2;
  while (!(jpg[at + 1]! >= 0xc0 && jpg[at + 1]! <= 0xc2)) at += 2 + jpg.readUInt16BE(at + 2);
  assert.deepEqual([jpg.readUInt16BE(at + 7), jpg.readUInt16BE(at + 5)], [1200, 630]);
});
