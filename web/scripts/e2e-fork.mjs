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
  });
  page.on("pageerror", (err) => bag.pageErrors.push(String(err)));
  page.on("response", (res) => {
    const status = res.status();
    if (status >= 400) bag.httpErrors.push(`${status} ${res.url()}`);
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
  await page.getByRole("button", { name: "Connect Wallet" }).click();
  const dialog = page.getByRole("dialog", { name: "Connect Wallet" });
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Connect MetaMask" }).click();
}

async function waitReady(page) {
  await page.getByText("OKPad").first().waitFor();
  const start = Date.now();
  while (Date.now() - start < 30_000) {
    const text = await page.locator("body").innerText();
    if (/#\d+/.test(text)) return;
    await page.waitForTimeout(250);
  }
  fail("block number did not appear");
}

async function fillLaunch(page, fields) {
  await clickTab(page, "Launch");
  await page.getByLabel("Name", { exact: true }).fill(fields.name ?? "");
  await page.getByLabel("Ticker", { exact: true }).fill(fields.symbol ?? "");
  if (fields.image !== undefined) await page.getByLabel("Image link").fill(fields.image);
  if (fields.description !== undefined) await page.getByLabel("Description").fill(fields.description);
  if (fields.website !== undefined) await page.getByLabel("Website").fill(fields.website);
  if (fields.devBuy !== undefined) await page.getByLabel("Initial buy in OKB (optional)").fill(fields.devBuy);
}

async function runViewport(browser, viewport, label) {
  const stamp = Date.now().toString(36).slice(-4).toUpperCase();
  const plainName = label === "mobile" ? `Mobile ${stamp}` : `Desk ${stamp}`;
  const buyName = label === "mobile" ? `MBuy ${stamp}` : `DBuy ${stamp}`;
  const plainSym = `${label === "mobile" ? "M" : "D"}${stamp}`.slice(0, 12);
  const buySym = `${label === "mobile" ? "B" : "Y"}${stamp}`.slice(0, 12);
  const bag = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  attachGuards(page, bag);

  await page.goto(APP, { waitUntil: "networkidle" });
  await waitReady(page);
  await assertNoOverflow(page, `${label} home`);

  // Disconnected wallet
  await clickTab(page, "Launch");
  await page.getByRole("button", { name: "Launch token" }).click();
  await page.getByRole("status").waitFor();
  if (!(await statusText(page)).includes("Connect a wallet")) fail(`${label} disconnected launch`);
  await assertClean(bag, `${label} disconnected`);
  await assertNoOverflow(page, `${label} disconnected`);

  // Wrong network prompts switch to 196
  await context.close();
  const wrong = await browser.newContext({ viewport });
  const wrongPage = await wrong.newPage();
  const wrongBag = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  attachGuards(wrongPage, wrongBag);
  await installProvider(wrongPage, {
    chainId: "0x1",
    account: account.address,
    rejectSwitch: true,
    rejectTx: false,
  });
  await wrongPage.goto(APP, { waitUntil: "networkidle" });
  await waitReady(wrongPage);
  await connectWallet(wrongPage);
  await wrongPage.getByRole("status").waitFor();
  const wrongStatus = await statusText(wrongPage);
  const switchCalls = await wrongPage.evaluate(() => window.__okpadWallet.switchCalls);
  if (!switchCalls.includes("0xc4") && !wrongStatus.includes("chain ID 196")) {
    fail(`${label} wrong network did not prompt chain 196: ${wrongStatus} ${switchCalls}`);
  }
  await assertNoOverflow(wrongPage, `${label} wrong network`);
  await assertClean(wrongBag, `${label} wrong network`);
  await wrong.close();

  // Rejected signature
  const rejectCtx = await browser.newContext({ viewport });
  const rejectPage = await rejectCtx.newPage();
  const rejectBag = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  attachGuards(rejectPage, rejectBag);
  await installProvider(rejectPage, {
    chainId: "0xc4",
    account: account.address,
    rejectSwitch: false,
    rejectTx: true,
  });
  await rejectPage.goto(APP, { waitUntil: "networkidle" });
  await waitReady(rejectPage);
  await connectWallet(rejectPage);
  await rejectPage.getByText("Connected").waitFor();
  await fillLaunch(rejectPage, { name: "Reject", symbol: "REJ" });
  await rejectPage.getByRole("button", { name: "Launch token" }).click();
  await rejectPage.getByRole("status").waitFor();
  const rejectStatus = await statusText(rejectPage);
  if (!/rejected/i.test(rejectStatus)) fail(`${label} reject status: ${rejectStatus}`);
  await rejectPage.getByText("OKPad").first().waitFor();
  await assertClean(rejectBag, `${label} reject`);
  await rejectCtx.close();

  // Insufficient balance
  await rpc("anvil_setBalance", [poor.address, "0x0"]);
  const poorCtx = await browser.newContext({ viewport });
  const poorPage = await poorCtx.newPage();
  const poorBag = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  attachGuards(poorPage, poorBag);
  await installProvider(poorPage, {
    chainId: "0xc4",
    account: poor.address,
    rejectSwitch: false,
    rejectTx: false,
  });
  await poorPage.goto(APP, { waitUntil: "networkidle" });
  await waitReady(poorPage);
  await connectWallet(poorPage);
  await poorPage.getByText("Connected").waitFor();
  await fillLaunch(poorPage, { name: "Poor", symbol: "POOR" });
  await poorPage.getByRole("button", { name: "Launch token" }).click();
  await poorPage.getByRole("status").waitFor();
  if (!(await statusText(poorPage)).includes("Insufficient OKB")) fail(`${label} insufficient: ${await statusText(poorPage)}`);
  await assertClean(poorBag, `${label} insufficient`);
  await poorCtx.close();

  // Invalid inputs and XSS
  const formCtx = await browser.newContext({ viewport });
  const formPage = await formCtx.newPage();
  const formBag = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  attachGuards(formPage, formBag);
  await installProvider(formPage, {
    chainId: "0xc4",
    account: account.address,
    rejectSwitch: false,
    rejectTx: false,
  });
  await formPage.goto(APP, { waitUntil: "networkidle" });
  await waitReady(formPage);
  await connectWallet(formPage);
  await formPage.getByText("Connected").waitFor();

  await fillLaunch(formPage, { name: "", symbol: "" });
  await formPage.getByRole("button", { name: "Launch token" }).click();
  await formPage.getByText("Name and ticker are required.").waitFor();

  await fillLaunch(formPage, { name: "NaNBuy", symbol: "NAN", devBuy: "NaN" });
  await formPage.getByRole("button", { name: "Launch token" }).click();
  await formPage.getByText("Enter a valid amount.").waitFor();

  await fillLaunch(formPage, { name: "ZeroBuy", symbol: "ZERO", devBuy: "0" });
  await formPage.getByRole("button", { name: "Launch token" }).click();
  await formPage.getByText("Launch submitted.").waitFor({ timeout: 60_000 });

  await fillLaunch(formPage, { name: "Huge", symbol: "HUGE", devBuy: "1000001" });
  await formPage.getByRole("button", { name: "Launch token" }).click();
  await formPage.getByText("Amount is too large.").waitFor();

  const xssCases = [
    { name: "<script>alert(1)</script>", symbol: "XSS" },
    { name: "Safe", symbol: "XSS", image: "javascript:alert(1)" },
    { name: "Safe", symbol: "XSS", image: "data:text/html,hi" },
    { name: "Safe", symbol: "XSS", description: "onerror=alert(1)" },
  ];
  for (const xss of xssCases) {
    await fillLaunch(formPage, xss);
    await formPage.getByRole("button", { name: "Launch token" }).click();
    await formPage.getByRole("status").waitFor();
    const text = await statusText(formPage);
    if (!/blocked markup|Only https/i.test(text)) fail(`${label} xss not blocked: ${text}`);
  }
  const injected = await formPage.evaluate(() => document.body.innerHTML.includes("<script>alert(1)</script>"));
  if (injected) fail(`${label} xss markup rendered`);

  await clickTab(formPage, "Trade");
  await formPage.getByLabel("OKB amount").fill("NaN");
  await formPage.getByTestId("trade-submit").filter({ hasText: /^Buy / }).click();
  await formPage.getByText("Enter a valid amount.").waitFor();
  await formPage.getByLabel("OKB amount").fill("0");
  await formPage.getByTestId("trade-submit").filter({ hasText: /^Buy / }).click();
  await formPage.getByText("Enter an amount greater than 0.").waitFor();
  await formPage.getByLabel("OKB amount").fill("1000001");
  await formPage.getByTestId("trade-submit").filter({ hasText: /^Buy / }).click();
  await formPage.getByText("Amount is too large.").waitFor();
  await assertNoOverflow(formPage, `${label} forms`);
  await assertClean(formBag, `${label} forms`);
  await formCtx.close();

  // Happy path
  const happy = await browser.newContext({ viewport });
  const happyPage = await happy.newPage();
  const happyBag = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  attachGuards(happyPage, happyBag);
  await installProvider(happyPage, {
    chainId: "0xc4",
    account: account.address,
    rejectSwitch: false,
    rejectTx: false,
  });
  await happyPage.goto(APP, { waitUntil: "networkidle" });
  await waitReady(happyPage);
  await connectWallet(happyPage);
  await happyPage.getByText("Connected").waitFor();

  await fillLaunch(happyPage, {
    name: plainName,
    symbol: plainSym,
    description: "Fork launch",
    image: "https://example.com/token.png",
  });
  await happyPage.getByRole("button", { name: "Launch token" }).click();
  await happyPage.getByText("Launch submitted.").waitFor({ timeout: 90_000 });

  await fillLaunch(happyPage, {
    name: buyName,
    symbol: buySym,
    description: "Fork launch with buy",
    devBuy: "0.05",
  });
  await happyPage.getByRole("button", { name: "Launch token" }).click();
  await happyPage.getByText("Launch submitted.").waitFor({ timeout: 90_000 });

  await clickTab(happyPage, "Explore");
  await happyPage.getByText(plainName, { exact: false }).first().waitFor({ timeout: 30_000 });
  await happyPage.getByText(buyName, { exact: false }).first().waitFor();
  if (label === "mobile") {
    await happyPage.screenshot({ path: path.join(ARTIFACTS, "v3-fork-explore-mobile.png"), fullPage: true });
  } else {
    await happyPage.screenshot({ path: path.join(ARTIFACTS, "v3-fork-explore-desktop.png"), fullPage: true });
  }
  await assertNoOverflow(happyPage, `${label} explore`);

  await clickTab(happyPage, "Trade");
  await happyPage.getByLabel("OKB amount").fill("0.05");
  await happyPage.getByTestId("trade-submit").filter({ hasText: /^Buy / }).click();
  await happyPage.getByText("Buy submitted.").waitFor({ timeout: 90_000 });
  await happyPage.getByRole("button", { name: "Sell", exact: true }).click();
  await happyPage.getByLabel("Token amount").fill("1");
  await happyPage.getByTestId("trade-submit").filter({ hasText: /^Sell / }).click();
  await happyPage.getByText("Sell submitted.").waitFor({ timeout: 90_000 });
  if (label === "mobile") {
    await happyPage.screenshot({ path: path.join(ARTIFACTS, "v3-fork-trade-mobile.png"), fullPage: true });
  }
  await assertNoOverflow(happyPage, `${label} trade`);

  await clickTab(happyPage, "Earn");
  await happyPage.getByRole("button", { name: "Collect pool fees" }).click();
  try {
    await happyPage.getByText("Pool fees collected.").waitFor({ timeout: 90_000 });
  } catch (err) {
    fail(`${label} collect status: ${await statusText(happyPage)}`);
  }
  await happyPage.getByRole("button", { name: "Claim creator fees" }).click();
  await happyPage.getByText("Creator fee claim submitted.").waitFor({ timeout: 90_000 });

  await clickTab(happyPage, "Burn");
  await happyPage.getByRole("button", { name: "Execute Buyback & Burn" }).click();
  await happyPage.getByText("Main token is not locked yet.").waitFor();
  await happyPage.getByText("Pending buyback").waitFor();
  await happyPage.getByText("Unset", { exact: true }).waitFor();
  const pendingText = await happyPage.getByText("Pending buyback").locator("xpath=..").innerText();
  if (!pendingText || /Pending buyback\s*0 OKB/.test(pendingText.replace(/\n/g, " "))) {
    fail(`${label} pending buyback stayed zero: ${pendingText}`);
  }
  if (label === "mobile") {
    await happyPage.screenshot({ path: path.join(ARTIFACTS, "v3-fork-burn-mobile.png"), fullPage: true });
  }
  await assertNoOverflow(happyPage, `${label} burn`);

  await happyPage.goto(`${APP}/docs`, { waitUntil: "networkidle" });
  const sections = [
    "Introduction and architecture",
    "Quickstart",
    "Launch and trade tokens on X Layer",
    "Launch a token",
    "Trade a token",
    "Fee split and buyback-and-burn",
    "Smart contracts and ABIs",
    "Security and non-custodial model",
    "FAQ",
    "Bigger Picture & Vision",
    "How We Support Builders & Creators",
  ];
  for (const title of sections) {
    await happyPage.getByRole("heading", { name: title }).waitFor();
  }
  await assertNoOverflow(happyPage, `${label} docs`);
  await assertClean(happyBag, `${label} happy`);
  await happy.close();

  return { label, viewport };
}

const chainId = await publicClient.getChainId();
if (chainId !== 196) fail(`expected fork chain 196, got ${chainId}`);

const browser = await chromium.launch({ headless: true });
const results = [];
results.push(await runViewport(browser, { width: 390, height: 844 }, "mobile"));
results.push(await runViewport(browser, { width: 1280, height: 800 }, "desktop"));
await browser.close();
console.log(JSON.stringify({ ok: true, results }, null, 2));
