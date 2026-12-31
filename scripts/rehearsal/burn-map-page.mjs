#!/usr/bin/env node
/**
 * The Burn Map page itself, against the chain that burn-map.mjs --keep left running: a production build with the local
 * contract addresses filled in the way a release does it (burnMapConfig.ts, then pin-code-hashes.mjs), and a browser
 * with a scripted wallet. Takes tiles through the page, rejects in the wallet, and gets beaten to a tile.
 *
 *   node scripts/rehearsal/burn-map-page.mjs [--work <folder>] [--port 8582] [--shots <folder>] [--reuse-build]
 *
 * Needs playwright (in web/node_modules) and Chromium; PLAYWRIGHT_CHROMIUM_EXECUTABLE can name one. Nothing leaves this
 * machine: the public X Layer nodes are answered by the local chain, and every other address is refused.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { loadViem, rpcClient } from "./chain.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const opt = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const RUN = path.join(path.resolve(opt("--work", "/tmp/okpad-rehearsal")), "burn-map");
const PORT = opt("--port", "8582");
const SHOTS = path.resolve(opt("--shots", path.join(RUN, "shots")));
const COPY = path.join(RUN, "site");
const SITE = `http://127.0.0.1:${PORT}`;
const { url, map, command, coins, keys } = JSON.parse(fs.readFileSync(path.join(RUN, "world.json"), "utf8"));
const LOGO = "https://raw.githubusercontent.com/okpad-rehearsal/fox.png"; // the picture of Paper Fox in burn-map.mjs

let failed = 0;
let current = null;
let undo = null;
const record = (what, ok, detail = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? ": " + detail : ""}`);
};
const children = new Set();
process.on("exit", () => children.forEach((child) => child.kill("SIGKILL")));
const env = { ...process.env, NEXT_PUBLIC_XLAYER_RPC_URL: url, NEXT_PUBLIC_PRIVY_APP_ID: "disabled", NEXT_TELEMETRY_DISABLED: "1" };
const run = (args, cwd, log) =>
  new Promise((resolve) => {
    const child = spawn("node", args, { cwd, env, stdio: ["ignore", fs.openSync(log, "w"), fs.openSync(log, "a")] });
    children.add(child);
    child.on("close", (code) => (children.delete(child), resolve(code)));
  });

async function buildSite() {
  fs.rmSync(COPY, { recursive: true, force: true });
  for (const dir of ["web", "scripts", "deployments"]) {
    fs.cpSync(path.join(REPO, dir), path.join(COPY, dir), { recursive: true, filter: (at) => !/\/(node_modules|\.next)$/.test(at) });
  }
  fs.symlinkSync(fs.realpathSync(path.join(REPO, "web/node_modules")), path.join(COPY, "web/node_modules"));
  const config = path.join(COPY, "web/lib/burnMapConfig.ts");
  const source = fs.readFileSync(config, "utf8");
  const filled = source.replace(/(const LIVE_ADDRESS: string = )"[^"]*"/, `$1"${map}"`).replace(/(const LIVE_COMMAND_ADDRESS: string = )"[^"]*"/, `$1"${command}"`);
  if (!filled.includes(map) || !filled.includes(command)) throw new Error("burnMapConfig.ts changed; update buildSite()");
  fs.writeFileSync(config, filled);
  const pin = await run(["scripts/pin-code-hashes.mjs", "--rpc", url, "--rpc", url.replace("127.0.0.1", "localhost"), "--write"], COPY, path.join(RUN, "pin.log"));
  const pins = fs.readFileSync(path.join(COPY, "web/lib/codeHashes.ts"), "utf8").toLowerCase();
  record("Release steps: addresses filled in and code pinned", pin === 0 && [map, command].every((a) => pins.includes(a.toLowerCase())), pin ? fs.readFileSync(path.join(RUN, "pin.log"), "utf8") : "");
  const built = await run(["node_modules/next/dist/bin/next", "build"], path.join(COPY, "web"), path.join(RUN, "build.log"));
  if (built !== 0) throw new Error("the site did not build, see " + path.join(RUN, "build.log"));
  record("Production build", true);
}

async function main() {
  const viem = await loadViem(REPO);
  const rpc = rpcClient(url);
  if (!process.argv.includes("--reuse-build")) await buildSite();
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = spawn("node", ["node_modules/next/dist/bin/next", "start", "-p", PORT, "-H", "127.0.0.1"], { cwd: path.join(COPY, "web"), env, stdio: ["ignore", fs.openSync(path.join(RUN, "site.log"), "w"), fs.openSync(path.join(RUN, "site.log"), "a")] });
  children.add(server);
  for (let i = 0; i < 120 && !(await fetch(SITE + "/api/map").then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 500));

  const mapAbi = JSON.parse(fs.readFileSync(path.join(REPO, "contracts/out/BurnMap.sol/BurnMap.json"), "utf8")).abi;
  const pub = viem.createPublicClient({ transport: viem.http(url), pollingInterval: 50 });
  const [alice, bob] = [keys.alice, keys.bob].map((key) => viem.privateKeyToAccount(key));
  const walletOf = (account) => viem.createWalletClient({ account, transport: viem.http(url) });
  const read = (functionName, args) => pub.readContract({ address: map, abi: mapAbi, functionName, args });
  /** Bob, faster than the person at the page. */
  const bobTakes = async (tile) => {
    const hash = await walletOf(bob).writeContract({ address: map, abi: mapAbi, functionName: "take", args: [tile, coins.taxed15, 10n ** 18n, 1n, 2n ** 40n], value: await read("priceOf", [tile]), chain: null });
    if ((await pub.waitForTransactionReceipt({ hash })).status !== "success") throw new Error("Bob's take failed");
  };

  undo = await rpc("evm_snapshot").then((id) => () => rpc("evm_revert", [id])); // so that it can run again
  const { chromium } = createRequire(path.join(REPO, "web/package.json"))("playwright");
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const wallet = { answer: "accept", asked: 0, before: null };
  await context.exposeFunction("rehearsalWallet", async (method, params) => {
    try {
      if (method === "eth_accounts" || method === "eth_requestAccounts") return { result: [alice.address] };
      if (method === "eth_sendTransaction") {
        wallet.asked += 1;
        if (wallet.answer === "reject") return { error: { code: 4001, message: "User rejected the request." } };
        await wallet.before?.();
        const { to, data, value, gas } = params[0];
        return { result: await walletOf(alice).sendTransaction({ to, data, value: BigInt(value ?? 0), gas: BigInt(gas), chain: null }) };
      }
      return { result: await rpc(method, params) };
    } catch (error) {
      return { error: { code: -32000, message: String(error.message).slice(0, 300) } };
    }
  });
  await context.addInitScript(() => {
    window.ethereum = {
      isMetaMask: true,
      request: async ({ method, params }) => {
        const answer = await window.rehearsalWallet(method, params ?? []);
        if (answer.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
        return answer.result;
      },
      on: () => {},
      removeListener: () => {},
    };
  });
  const refused = new Set();
  await context.route((at) => at.origin !== SITE, async (route) => {
    const request = route.request();
    const at = new URL(request.url());
    if (request.url() === LOGO) return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#e76f51"/><path d="M2 2l2 2h2l2-2v4L5 9 2 6z" fill="#fff"/></svg>' });
    if (/^(rpc\.xlayer\.tech|xlayerrpc\.okx\.com|127\.0\.0\.1)$/.test(at.hostname)) {
      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (request.method() !== "POST") return route.fulfill({ status: 204, headers: cors });
      const answer = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: request.postData() });
      return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: await answer.text() });
    }
    refused.add(at.hostname);
    return route.abort();
  });
  const page = await context.newPage();
  const errors = new Set();
  page.on("pageerror", (e) => errors.add(e.message.slice(0, 200)));
  page.on("console", (m) => m.type() === "error" && errors.add(m.text().slice(0, 200)));
  current = page;
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `burn-map-${name}.png`), fullPage: true });
  const tile = (id) => page.locator(`[data-tile="${id}"]`);
  const panel = page.getByTestId("tile-panel");
  const submit = page.getByTestId("take-submit");
  const says = (pattern, timeout = 30_000) => panel.getByText(pattern).first().waitFor({ timeout }).then(() => true, () => false);
  const openTile = async (id) => {
    await tile(id).click();
    await panel.getByRole("heading").first().waitFor();
  };
  const pick = async (name) => {
    if (await panel.getByRole("button", { name: "Change" }).count()) await panel.getByRole("button", { name: "Change" }).click();
    await panel.getByTestId("coin-rows").getByText(name).first().click({ timeout: 30_000 });
    await panel.getByText("burned, about").waitFor();
    await panel.getByText("Checking…").waitFor({ state: "detached", timeout: 30_000 }).catch(() => {});
  };
  const tilesOf = async (coin) => (await read("statsOfMany", [[coin]]))[0].tiles;

  await page.goto(SITE + "/map");
  await page.getByTestId("burn-map").waitFor();
  record("The page shows the tiles taken before", (await tile(55).getAttribute("aria-label")) === "F6, Paper Fox" && (await tile(22).getAttribute("aria-label")) === "C3, free");

  // ---------- rejected in the wallet, then taken ----------
  await openTile(22);
  await pick("Paper Fox");
  const connect = await submit.innerText();
  await submit.click();
  const choice = page.getByRole("button", { name: "Connect MetaMask" });
  if (await choice.first().waitFor({ timeout: 5_000 }).then(() => true, () => false)) await choice.first().click();
  await panel.getByText(/^Take C3 for/).waitFor({ timeout: 30_000 });
  record("A visitor connects from the tile and keeps the choices", /Connect wallet to take C3/.test(connect) && (await panel.getByText("Paper Fox").count()) > 0, await submit.innerText());
  wallet.answer = "reject";
  const nonce = await pub.getTransactionCount({ address: alice.address });
  await submit.click();
  const cancelled = await says(/You cancelled in your wallet\. Nothing was spent\./);
  record("Rejected in the wallet: said so, nothing sent, button free again", cancelled && wallet.asked === 1 && (await pub.getTransactionCount({ address: alice.address })) === nonce && (await submit.isEnabled()), cancelled ? "" : await panel.innerText());
  await shot("rejected");

  wallet.answer = "accept";
  const before = await tilesOf(coins.plain15);
  await submit.click();
  const won = await says(/C3 is yours for PFOX\..*PFOX burned\./);
  const [row] = await read("tiles", [22, 1]);
  record("Taken through the page", won && row.coin === coins.plain15 && row.by === alice.address && (await tilesOf(coins.plain15)) === before + 1, won ? await panel.getByText(/is yours/).first().innerText() : await panel.innerText());
  const logo = tile(22).locator("img");
  await logo.waitFor({ timeout: 20_000 }).catch(() => {});
  const drawn = await logo.evaluate((img, want) => img.complete && img.naturalWidth > 0 && img.src === want, LOGO).catch(() => false);
  record("The coin's logo is on the tile", drawn && (await tile(22).getAttribute("aria-label")) === "C3, Paper Fox");
  const standings = page.locator("section", { has: page.locator("#standings-heading") });
  const feed = page.locator("section", { has: page.locator("#feed-heading") });
  const count = `${before + 1} tiles`;
  await standings.getByText(count).first().waitFor({ timeout: 15_000 }).catch(() => {});
  const line = (await standings.locator("li", { hasText: "Paper Fox" }).innerText()).replace(/\s+/g, " ");
  const newest = (await feed.locator("li").first().innerText()).replace(/\s+/g, " ");
  record("Standings and latest captures follow", line.includes(count) && /PFOX took C3/.test(newest), `${line} | ${newest}`);
  await shot("taken");

  // ---------- beaten to a tile ----------
  await openTile(33);
  await page.waitForTimeout(1_000);
  await panel.getByText("Checking…").waitFor({ state: "detached", timeout: 30_000 }).catch(() => {});
  let asked = wallet.asked;
  await bobTakes(33);
  await submit.click();
  const early = await says(/Someone took D4 a moment ago, so it costs more now\. Nothing was spent\./);
  record("Beaten before the wallet opens: no request, told why", early && wallet.asked === asked, early ? "" : await panel.innerText());
  const newPrice = await panel.getByText(/^Take D4 for 0\.006/).waitFor({ timeout: 20_000 }).then(() => true, () => false);
  record("The button follows the new price", newPrice, await submit.innerText());
  await shot("beaten-early");

  await openTile(34);
  await page.waitForTimeout(1_000);
  await panel.getByText("Checking…").waitFor({ state: "detached", timeout: 30_000 }).catch(() => {});
  const held = await pub.getBalance({ address: alice.address });
  asked = wallet.asked;
  wallet.before = () => bobTakes(34); // while the request is open in the wallet
  await submit.click();
  const late = await says(/D5 was not taken, most often because someone took it first\. Nothing was spent\./);
  wallet.before = null;
  const cost = held - (await pub.getBalance({ address: alice.address }));
  const [row34] = await read("tiles", [34, 1]);
  record("Beaten while the wallet was open: only the network fee was paid", late && wallet.asked === asked + 1 && row34.by === bob.address && cost > 0n && cost < 10n ** 14n, late ? `${viem.formatEther(cost)} OKB fee` : await panel.innerText());
  await tile(34).locator("img, svg").first().waitFor({ timeout: 20_000 }).catch(() => {});
  record("The board shows who was faster", (await tile(34).getAttribute("aria-label")) === "D5, Slow Snail");

  // ---------- a taxed V1.6 coin, and taking the lost tile back ----------
  await openTile(34);
  await pick("Night Tram");
  await panel.getByText(/^Take D5 for 0\.006/).waitFor({ timeout: 20_000 }).catch(() => {});
  await submit.click();
  const back = await says(/D5 is yours for TRAM\./);
  record("Taken back at the higher price for a taxed V1.6 coin", back && (await read("tiles", [34, 1]))[0].coin === coins.taxed16, back ? "" : await panel.innerText());

  const swapped = await page.locator('[data-tile="34"][aria-label="D5, Night Tram"]').waitFor({ timeout: 20_000 }).then(() => true, () => false);
  const top = (await feed.locator("li").first().innerText()).replace(/\s+/g, " ");
  record("Board and captures follow within seconds", swapped && /TRAM took D5/.test(top), top);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(SITE + "/map?tile=C3");
  await panel.waitFor();
  await page.waitForTimeout(1_500);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  record("Phone width: nothing sticks out", wide <= 0);
  await shot("390");
  record("No page errors", errors.size === 0, [...errors].join(" | "));
  if (refused.size) console.log("      refused addresses: " + [...refused].join(", "));
  await browser.close();
  await undo();
  console.log(failed ? `\n${failed} checks failed` : "\nAll checks passed");
  process.exit(failed ? 1 : 0);
}

main().catch(async (error) => {
  await current?.screenshot({ path: path.join(SHOTS, "burn-map-stopped.png") }).catch(() => {});
  await undo?.();
  console.error(error);
  process.exit(1);
});
