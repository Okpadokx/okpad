import { chromium } from "playwright";
import { createWalletClient, createPublicClient, http, hexToBigInt, numberToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import fs from "node:fs";
import path from "node:path";
import { assertLocalFork } from "./fork-safety.mjs";

const APP = process.env.E2E_APP_URL || "http://127.0.0.1:3000";
const RPC = process.env.E2E_RPC_URL || "http://127.0.0.1:8546";
const ARTIFACTS = process.env.E2E_ARTIFACTS_DIR || "/opt/cursor/artifacts";
await assertLocalFork(RPC);
const KEY = process.env.E2E_PRIVATE_KEY;
const POOR_KEY = process.env.E2E_POOR_PRIVATE_KEY;
if (!KEY || !POOR_KEY) {
  throw new Error("Set E2E_PRIVATE_KEY and E2E_POOR_PRIVATE_KEY before running the fork e2e script.");
}

const account = privateKeyToAccount(KEY);
const poor = privateKeyToAccount(POOR_KEY);
const publicClient = createPublicClient({ transport: http(RPC) });
const wallet = createWalletClient({ account, transport: http(RPC) });

fs.mkdirSync(ARTIFACTS, { recursive: true });

function fail(message) {
  throw new Error(message);
}

async function rpc(method, params = []) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) {
    const err = new Error(json.error.message || "rpc error");
    err.code = json.error.code;
    err.data = json.error.data;
    throw err;
  }
  return json.result;
}

async function installProvider(page, options) {
  await page.exposeFunction("__okpadRpc", async (method, params) => rpc(method, params || []));
  await page.exposeFunction("__okpadSend", async (tx) => {
    if (options.rejectTx) {
      const err = new Error("User rejected the request.");
      err.code = 4001;
      throw err;
    }
    const from = (tx.from || options.account).toLowerCase();
    const signer = from === poor.address.toLowerCase() ? poor : account;
    const client = createWalletClient({ account: signer, transport: http(RPC) });
    const hash = await client.sendTransaction({
      account: signer,
      to: tx.to,
      data: tx.data,
      value: tx.value ? hexToBigInt(tx.value) : 0n,
      gas: tx.gas ? hexToBigInt(tx.gas) : undefined,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error("Transaction reverted.");
    return hash;
  });
  await page.addInitScript((cfg) => {
    const state = {
      chainId: cfg.chainId,
      account: cfg.account,
      rejectSwitch: cfg.rejectSwitch,
      switchCalls: [],
    };
    window.__okpadWallet = state;
    const provider = {
      isMetaMask: true,
      request: async ({ method, params }) => {
        if (method === "eth_chainId") return state.chainId;
        if (method === "eth_accounts" || method === "eth_requestAccounts") return [state.account];
        if (method === "wallet_switchEthereumChain") {
          state.switchCalls.push(params[0].chainId);
          if (state.rejectSwitch) {
            const err = new Error("User rejected the request.");
            err.code = 4001;
            throw err;
          }
          state.chainId = params[0].chainId;
          return null;
        }
        if (method === "wallet_addEthereumChain") return null;
        if (method === "eth_sendTransaction") return window.__okpadSend(params[0]);
        return window.__okpadRpc(method, params || []);
      },
      on: () => {},
      removeListener: () => {},
    };
    window.ethereum = provider;
  }, options);
}

function attachGuards(page, bag) {
  page.on("console", (msg) => {
    if (msg.type() === "error") bag.consoleErrors.push(msg.text());
    if (msg.text().includes("E2E_PREFLIGHT")) bag.rpcErrors.push(msg.text().slice(0, 900));
  });
  page.on("pageerror", (err) => bag.pageErrors.push(String(err)));
  page.on("response", async (res) => {
    const status = res.status();
    if (status >= 400) bag.httpErrors.push(`${status} ${res.url()}`);
    if (!/\/api\/rpc\?|127\.0\.0\.1:8546/.test(res.url())) return;
    try {
      const body = await res.json();
      if (!body?.error) return;
      const method = res.request().postDataJSON()?.method;
      if (method !== "eth_call" && method !== "eth_estimateGas") return;
      bag.rpcErrors.push({ method, code: body.error.code, message: String(body.error.message).slice(0, 300), selector: typeof body.error.data === "string" ? body.error.data.slice(0, 10) : undefined });
    } catch { /* non-JSON response */ }
  });
}

async function assertNoOverflow(page, label) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return { scroll: doc.scrollWidth, client: doc.clientWidth };
  });
  if (overflow.scroll > overflow.client + 1) {
    fail(`${label} horizontal overflow ${overflow.scroll} > ${overflow.client}`);
  }
}

async function assertClean(bag, label) {
  if (bag.consoleErrors.length) fail(`${label} console errors: ${bag.consoleErrors.join(" | ")}`);
  if (bag.pageErrors.length) fail(`${label} page errors: ${bag.pageErrors.join(" | ")}`);
  if (bag.httpErrors.length) fail(`${label} http errors: ${bag.httpErrors.join(" | ")}`);
}

async function statusText(page) {
  const loc = page.getByRole("status");
  if ((await loc.count()) === 0) return "";
  return (await loc.first().textContent()) || "";
}

async function clickTab(page, name) {
  const navButton = page.getByRole("navigation", { name: "App sections" }).getByRole("button", { name, exact: true }).filter({ visible: true });
  if ((await navButton.count()) > 0) {
    await navButton.click();
    return;
  }
  await page.getByRole("button", { name, exact: true }).filter({ visible: true }).click();
}

async function connectWallet(page) {
  // The server renders the button before React attaches its click handler.
  // Wait for hydration so the first click cannot be lost on a cold build.
  await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some((button) =>
    button.textContent?.trim() === "Connect" && Object.keys(button).some((key) =>
      key.startsWith("__reactProps$") && typeof button[key]?.onClick === "function"
    )
  ), undefined, { timeout: 60_000 });
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Connect Wallet" });
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Connect MetaMask" }).click();
}

async function waitReady(page) {
  await page.getByRole("heading", { name: /Drop it\.\s*Trade it\./ }).waitFor({ timeout: 60_000 });
  await page.getByText(/traded in the last 24 hours/).waitFor({ timeout: 60_000 });
}

async function fillLaunch(page, name, symbol, firstBuy = "") {
  await clickTab(page, "Launch");
  await page.getByTestId("launch-step-token").waitFor({ state: "visible" });
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Ticker", { exact: true }).fill(symbol);
  await page.getByLabel("Description").fill("Fork browser test");
  await page.getByTestId("launch-next").click();
  await page.getByTestId("launch-step-market").waitFor({ state: "visible" });
  if (firstBuy) await page.getByLabel("Your first buy").fill(firstBuy);
  await page.getByTestId("launch-next").click();
  await page.getByTestId("launch-step-fees").waitFor({ state: "visible" });
  await page.getByTestId("launch-next").click();
  await page.getByTestId("launch-step-review").waitFor({ state: "visible" });
}

async function runViewport(browser, viewport, label) {
  const stamp = Date.now().toString(36).slice(-4).toUpperCase();
  const name = (label === "mobile" ? "Mobile " : "Desktop ") + stamp;
  const symbol = (label === "mobile" ? "M" : "D") + stamp;
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const bag = { consoleErrors: [], pageErrors: [], httpErrors: [], rpcErrors: [] };
  attachGuards(page, bag);
  try {
    await installProvider(page, { chainId: "0xc4", account: account.address, rejectSwitch: false, rejectTx: false });
    await page.goto(APP, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await waitReady(page);
    await assertNoOverflow(page, label + " home");

    await connectWallet(page);
    await page.getByRole("button", { name: new RegExp(account.address.slice(0, 6), "i") }).waitFor();
    await clickTab(page, "Launch");
    await page.getByTestId("launch-next").click();
    const nameInput = page.getByLabel("Name", { exact: true });
    if ((await nameInput.getAttribute("aria-invalid")) !== "true") fail(label + " missing name was accepted");

    await fillLaunch(page, name, symbol, "0.05");
    await assertNoOverflow(page, label + " launch review");
    await page.getByTestId("launch-submit").click();
    const launchResult = page.locator('[data-testid="launch-success"], [data-testid="launch-feedback"][role="alert"]').first();
    await launchResult.waitFor({ timeout: 120_000 });
    if (!(await page.getByTestId("launch-success").isVisible())) {
      fail(label + " launch failed: " + await launchResult.innerText());
    }
    const address = (await page.getByTestId("launch-token-address").textContent())?.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(address || "")) fail(label + " missing launched token address");
    await page.getByRole("link", { name: "Open token page" }).click();
    await page.getByLabel("You pay", { exact: true }).waitFor({ timeout: 60_000 });
    await page.getByLabel("You pay", { exact: true }).fill("0.02");
    await page.getByTestId("trade-submit").click();
    await page.locator('[data-testid="trade-feedback"][data-tone="success"]').waitFor({ timeout: 120_000 });
    await page.getByRole("group", { name: "Buy or sell" }).getByRole("button", { name: "Sell" }).click();
    await page.getByLabel("You sell", { exact: true }).fill("1");
    await page.getByTestId("trade-submit").click();
    await page.locator('[data-testid="trade-feedback"][data-tone="success"]').waitFor({ timeout: 120_000 });
    await assertNoOverflow(page, label + " trade");
    await page.screenshot({ path: path.join(ARTIFACTS, "fork-trade-" + label + ".png"), fullPage: true });

    for (const route of ["/?tab=launch", "/analytics", "/leaderboard", "/docs"]) {
      const response = await page.goto(APP + route, { waitUntil: "domcontentloaded", timeout: 60_000 });
      if (!response?.ok()) fail(label + " route failed: " + route + " " + response?.status());
      await page.getByRole("main").waitFor();
      await assertNoOverflow(page, label + " " + route);
    }
    await assertClean(bag, label);
    return { label, viewport, launchedToken: address };
  } catch (error) {
    await page.screenshot({ path: path.join(ARTIFACTS, "fork-failure-" + label + ".png"), fullPage: true }).catch(() => {});
    console.error("Visible page:", (await page.locator("body").innerText().catch(() => "")).slice(0, 6000));
    console.error("Browser errors:", JSON.stringify(bag));
    throw error;
  } finally {
    await context.close();
  }
}

const chainId = await publicClient.getChainId();
if (chainId !== 196) fail("expected fork chain 196, got " + chainId);
const browser = await chromium.launch({ headless: true });
try {
  const results = [];
  results.push(await runViewport(browser, { width: 390, height: 844 }, "mobile"));
  results.push(await runViewport(browser, { width: 1280, height: 800 }, "desktop"));
  console.log(JSON.stringify({ ok: true, results }, null, 2));
} finally {
  await browser.close();
}
