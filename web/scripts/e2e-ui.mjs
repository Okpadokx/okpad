import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const APP = process.env.E2E_APP_URL || "http://127.0.0.1:3000";
const ARTIFACTS = "/opt/cursor/artifacts";
fs.mkdirSync(ARTIFACTS, { recursive: true });

const SECTIONS = [
  "Introduction and architecture",
  "Quickstart",
  "Direct Uniswap V3 launchpad",
  "Quote pairs",
  "Launch tax",
  "Launch a token",
  "Trade a token",
  "Fee split and buyback-and-burn",
  "Smart contracts and ABIs",
  "Security and non-custodial model",
  "FAQ",
  "Bigger Picture & Vision",
  "How We Support Builders & Creators",
];

const SAMPLE = "0x1111111111111111111111111111111111111111";

function fail(message) {
  throw new Error(message);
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

async function assertAboveBottomNav(page, locator, label) {
  const nav = page.getByRole("navigation", { name: "App sections" });
  await locator.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
  const box = await locator.boundingBox();
  const navBox = await nav.boundingBox();
  if (!box || !navBox) fail(`${label} missing layout box`);
  if (box.y + box.height > navBox.y - 12) {
    fail(`${label} covered by bottom nav: fieldBottom=${box.y + box.height} navTop=${navBox.y}`);
  }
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

async function clickTab(page, name) {
  const navButton = page.getByRole("navigation", { name: "App sections" }).getByRole("button", { name, exact: true }).filter({ visible: true });
  if ((await navButton.count()) > 0) {
    await navButton.click();
    return;
  }
  await page.getByRole("button", { name, exact: true }).filter({ visible: true }).click();
}

async function installMockWallet(page, options = {}) {
  await page.addInitScript((cfg) => {
    const account = cfg.account;
    const provider = {
      isMetaMask: true,
      request: async ({ method }) => {
        if (method === "eth_chainId") return cfg.chainId;
        if (method === "eth_accounts" || method === "eth_requestAccounts") return [account];
        if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
        if (method === "personal_sign") return "0x" + "11".repeat(65);
        if (method === "eth_getBalance") return "0x0";
        throw new Error(`unsupported ${method}`);
      },
      on: () => {},
      removeListener: () => {},
    };
    window.ethereum = provider;
    const announce = () => {
      window.dispatchEvent(
        new CustomEvent("eip6963:announceProvider", {
          detail: {
            info: { uuid: "e2e-metamask", name: "MetaMask", rdns: "io.metamask", icon: "" },
            provider,
          },
        }),
      );
    };
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
  }, { account: SAMPLE, chainId: options.chainId || "0x7a0" });
}

async function runViewport(browser, viewport, label) {
  const bag = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  attachGuards(page, bag);

  await page.goto(APP, { waitUntil: "networkidle" });
  await page.getByText("OKPad").first().waitFor({ state: "visible" });
  await page.getByText("Tokens Launched").waitFor();
  await page.getByText("Tokens Launched").waitFor();
  await page.getByText("24h Volume").waitFor();
  await page.getByText("Total Trades").waitFor();
  await page.getByText("Pending Buyback OKB").waitFor();
  await page.getByRole("button", { name: "Last Trade" }).waitFor();
  await page.getByRole("button", { name: "Movers" }).waitFor();
  await page.getByRole("button", { name: "Newest" }).waitFor();
  await page.getByRole("button", { name: "Market Cap" }).waitFor();
  await page.getByRole("button", { name: "Watchlist ★" }).click();
  await page.getByText("No watched tokens").waitFor();
  await page.getByRole("button", { name: "Newest" }).click();
  await page.getByRole("button", { name: "All", exact: true }).waitFor();
  await page.getByRole("button", { name: "OKB", exact: true }).waitFor();
  await page.getByRole("button", { name: "USDC", exact: true }).waitFor();
  await page.getByRole("button", { name: "Stocks", exact: true }).waitFor();
  await page.getByRole("link", { name: "Leaderboard" }).first().waitFor();
  await page.getByRole("link", { name: "Profile" }).first().waitFor();
  if (label === "mobile") {
    const bottom = page.getByRole("navigation", { name: "App sections" });
    await bottom.getByRole("button", { name: "Explore", exact: true }).waitFor();
    await bottom.getByRole("button", { name: "Launch", exact: true }).waitFor();
    await bottom.getByRole("button", { name: "Trade", exact: true }).waitFor();
    await bottom.getByRole("button", { name: "Earn", exact: true }).waitFor();
    await bottom.getByRole("link", { name: "Profile" }).waitFor();
    if ((await bottom.getByRole("button", { name: "Burn", exact: true }).count()) > 0) fail("mobile bottom nav still has Burn");
    await page.getByLabel("Quick links").getByRole("button", { name: "Burn", exact: true }).waitFor();
    await page.getByLabel("Quick links").getByRole("link", { name: "Leaderboard" }).waitFor();
    await page.getByLabel("Quick links").getByRole("link", { name: "Docs" }).waitFor();
    if ((await page.getByLabel("Quick links").getByRole("link", { name: "Profile" }).count()) > 0) {
      fail("mobile quick links still group Profile with Docs");
    }
  }
  await assertNoOverflow(page, `${label} explore`);
  if (label === "mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS, "v1-explore-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "nav-polish-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "dark-explore-mobile.png"), fullPage: true });
  } else {
    await page.screenshot({ path: path.join(ARTIFACTS, "dark-explore-desktop.png"), fullPage: true });
  }

  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("dialog", { name: "Jump search" }).waitFor();
  await page.getByPlaceholder("Search token, ticker, or 0x address").fill(SAMPLE);
  await page.getByRole("button", { name: SAMPLE.slice(0, 6) + "…" + SAMPLE.slice(-4) }).click();
  await page.getByRole("heading", { name: "Wallet profile" }).waitFor();
  await page.goto(APP, { waitUntil: "networkidle" });
  await page.keyboard.press("Control+K");
  await page.getByRole("dialog", { name: "Jump search" }).waitFor();
  await page.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Connect Wallet" }).click();
  const modal = page.getByRole("dialog", { name: "Connect Wallet" });
  await modal.waitFor();
  for (const name of ["OKX Wallet", "MetaMask", "Rabby", "Coinbase Wallet", "Phantom", "Bitget Wallet", "Trust Wallet"]) {
    await modal.getByText(name, { exact: true }).waitFor();
  }
  await modal.getByRole("link", { name: "Open OKX Wallet" }).waitFor();
  await modal.getByRole("link", { name: "Install MetaMask" }).waitFor();
  await modal.getByRole("button", { name: "Add / Switch to X Layer (196)" }).waitFor();
  await assertNoOverflow(page, `${label} wallet modal`);
  if (label === "mobile") {
    await modal.getByText("Trust Wallet", { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(ARTIFACTS, "wallet-modal-mobile.png") });
    await modal.getByText("OKX Wallet", { exact: true }).scrollIntoViewIfNeeded();
  }
  await modal.getByRole("button", { name: "Close" }).click();

  await clickTab(page, "Launch");
  await page.getByRole("button", { name: "Launch token" }).waitFor();
  await page.getByText("Pair With").waitFor();
  await page.getByRole("button", { name: "OKB", exact: true }).waitFor();
  await page.getByRole("button", { name: "USDC", exact: true }).waitFor();
  await page.getByText("Creator fee recipient (optional)").waitFor();
  await page.getByPlaceholder("0x... X Layer wallet address").waitFor();
  await page.getByText("Wallet address (0x...) that receives the 70% creator fees. Leave blank to use your connected wallet.").waitFor();
  await page.getByRole("button", { name: "Tax 0%" }).waitFor();
  await page.getByRole("button", { name: "Tax 1%" }).waitFor();
  await page.getByRole("button", { name: "Tax 2%" }).waitFor();
  await page.getByRole("button", { name: "Tax 3%" }).waitFor();
  await page.getByText("Immutable at launch · capped at 5%").waitFor();
  await page.getByText("Tax: 0% · immutable").waitFor();
  await page.getByRole("button", { name: "Tax 2%" }).click();
  await page.getByText("Tax: 2% · immutable").waitFor();
  await page.getByRole("button", { name: "Tax 0%" }).click();
  await page.getByText("Tax: 0% · immutable").waitFor();
  const launchText = await page.locator("body").innerText();
  if (/extra tax/i.test(launchText) || launchText.includes("Fee / Tax") || launchText.includes("Fee/Tax")) {
    fail(`${label} launch still has extra tax or Fee/Tax wording`);
  }
  await page.getByRole("button", { name: /~\$[0-9.]+k MC · 32 OKB/ }).waitFor();
  await page.getByRole("button", { name: /~\$[0-9.]+k MC · 100 OKB/ }).waitFor();
  await page.getByRole("button", { name: /~\$[0-9.]+k MC · 200 OKB/ }).waitFor();
  await page.getByText(/~\$[0-9.]+k MC · 32 OKB/).first().waitFor();
  await page.getByRole("button", { name: "USDC", exact: true }).click();
  await page.getByRole("button", { name: /~\$[0-9.]+k MC · 3,000 USDC/ }).waitFor();
  await page.getByRole("button", { name: /~\$[0-9.]+k MC · 9,375 USDC/ }).waitFor();
  await page.getByRole("button", { name: /~\$[0-9.]+k MC · 18,750 USDC/ }).waitFor();
  await page.getByRole("button", { name: /NVDA · wNVDAx/ }).click();
  await page.getByRole("button", { name: /~\$[0-9.]+k MC · .* wNVDAx/ }).first().waitFor();
  const stockButtons = page.getByRole("button", { name: /~\$[0-9.]+k MC · .* wNVDAx/ });
  if ((await stockButtons.count()) < 3) fail(`${label} stock presets missing USD MC and quote amount`);
  await page.getByRole("button", { name: "OKB", exact: true }).click();
  const launchAfterQuotes = await page.locator("body").innerText();
  if (launchAfterQuotes.includes("Fee split on collected pool fees") || launchAfterQuotes.includes("70% Creator") || launchAfterQuotes.includes("20% Buyback & Burn")) {
    fail(`${label} launch still shows the fee-split card`);
  }
  await assertNoOverflow(page, `${label} launch`);
  if (label === "mobile") {
    await assertAboveBottomNav(page, page.getByPlaceholder("0x... X Layer wallet address"), `${label} fee recipient`);
    await assertAboveBottomNav(page, page.getByText("Wallet address (0x...) that receives the 70% creator fees. Leave blank to use your connected wallet."), `${label} fee helper`);
    await assertAboveBottomNav(page, page.getByRole("button", { name: "Launch token" }), `${label} launch button`);
    await page.getByPlaceholder("0x... X Layer wallet address").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(ARTIFACTS, "launch-ux-fixes-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "v1-launch-quotes-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "dark-launch-mobile.png"), fullPage: true });
  }

  await clickTab(page, "Trade");
  await page.getByRole("button", { name: "Buy on Uniswap V3" }).waitFor();
  await page.getByText("Pool fee: 1%.").waitFor();
  const tradeText = await page.locator("body").innerText();
  if (tradeText.includes("70% creator / 10% treasury / 20% buyback") || tradeText.includes("Fee split")) {
    fail(`${label} trade still shows the fee-split breakdown`);
  }
  await assertNoOverflow(page, `${label} trade`);
  if (label === "mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS, "dark-trade-mobile.png"), fullPage: true });
  }

  await clickTab(page, "Earn");
  await page.getByRole("button", { name: "Collect pool fees" }).waitFor();
  await page.getByRole("button", { name: "Claim creator fees" }).waitFor();
  await page.getByRole("button", { name: "Claim creator fees" }).click();
  await page.getByRole("status").waitFor();
  const earnStatus = (await page.getByRole("status").textContent()) || "";
  if (!/Connect a wallet|Awaiting deployment/.test(earnStatus)) fail(`${label} earn preflight status: ${earnStatus}`);
  await assertNoOverflow(page, `${label} earn`);

  await clickTab(page, "Burn");
  await page.getByText("Pending buyback").waitFor();
  await page.getByText("Unset", { exact: true }).waitFor();
  const burnText = await page.locator("body").innerText();
  if (burnText.includes("Fee split") || burnText.includes("70% creator · 10% platform treasury · 20% buyback and burn")) {
    fail(`${label} burn still shows the fee-split card`);
  }
  await page.getByRole("button", { name: "Execute Buyback & Burn" }).click();
  await page.getByRole("status").waitFor();
  const burnStatus = (await page.getByRole("status").textContent()) || "";
  if (!/Connect a wallet|Awaiting deployment/.test(burnStatus)) fail(`${label} burn preflight status: ${burnStatus}`);
  await assertNoOverflow(page, `${label} burn`);

  await page.goto(`${APP}/profile`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Profile" }).waitFor();
  await assertNoOverflow(page, `${label} profile empty`);

  await page.goto(`${APP}/profile/not-an-address`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Invalid address" }).waitFor();
  await assertNoOverflow(page, `${label} profile invalid`);

  await page.goto(`${APP}/profile/${SAMPLE}`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Wallet profile" }).waitFor();
  await page.getByRole("tab", { name: "Tokens Created" }).waitFor();
  await page.getByRole("tab", { name: "Holdings" }).click();
  await page.getByRole("tab", { name: "Creator Fees" }).click();
  await page.getByRole("tab", { name: "Activity" }).click();
  await assertNoOverflow(page, `${label} profile`);
  if (label === "mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS, "profile-mobile.png"), fullPage: true });
  }

  await page.goto(`${APP}/token/not-an-address`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Invalid address" }).waitFor();
  await assertNoOverflow(page, `${label} token invalid`);

  await page.goto(`${APP}/token/${SAMPLE}`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Token not found" }).waitFor();
  await assertNoOverflow(page, `${label} token missing`);
  if (label === "mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS, "v1-token-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "token-page-mobile.png"), fullPage: true });
  } else {
    await page.screenshot({ path: path.join(ARTIFACTS, "token-page-desktop.png"), fullPage: true });
  }

  await page.goto(`${APP}/leaderboard`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Top Creators" }).waitFor();
  await page.getByRole("heading", { name: "Top Traders" }).waitFor();
  await page.getByText("Awaiting deployment. Counters stay at 0.").first().waitFor();
  await assertNoOverflow(page, `${label} leaderboard`);

  await page.goto(`${APP}/docs`, { waitUntil: "networkidle" });
  await page.getByText("OKPad docs").waitFor();
  for (const title of SECTIONS) {
    await page.getByRole("heading", { name: title }).waitFor();
  }
  const docsText = await page.locator("body").innerText();
  if (!docsText.includes("70%") || !docsText.includes("10% to the platform treasury") || !docsText.includes("20% to buy back")) {
    fail(`${label} docs missing 70/10/20 split`);
  }
  if (/extra tax/i.test(docsText) || docsText.includes("Fee / Tax") || docsText.includes("Fee/Tax")) {
    fail(`${label} docs still has extra tax or Fee/Tax wording`);
  }
  await page.getByRole("heading", { name: "Bigger Picture & Vision" }).waitFor();
  const vision = await page.locator("#vision").innerText();
  if (!vision.includes("196")) fail(`${label} docs vision missing chain 196`);
  if (!vision.includes("Unset")) fail(`${label} docs vision missing Unset`);
  const builders = await page.locator("#builders").innerText();
  if (!builders.includes("70%")) fail(`${label} docs builders missing 70%`);
  if (!builders.includes("Planned")) fail(`${label} docs builders missing Planned`);
  const plannedCount = await page.locator("#builders").getByText("Planned", { exact: true }).count();
  if (plannedCount < 3) fail(`${label} docs builders planned labels ${plannedCount}`);
  if (label === "mobile") {
    await page.getByRole("navigation", { name: "Docs sections" }).waitFor();
  } else {
    await page.getByRole("navigation", { name: "Docs sidebar" }).waitFor();
  }
  await assertNoOverflow(page, `${label} docs`);
  await page.screenshot({
    path: path.join(ARTIFACTS, label === "mobile" ? "dark-docs-mobile.png" : "v1-docs-desktop.png"),
    fullPage: true,
  });
  await page.locator("#vision").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(ARTIFACTS, label === "mobile" ? "dark-docs-vision-mobile.png" : "dark-docs-vision-desktop.png"),
  });
  await page.locator("#builders").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(ARTIFACTS, label === "mobile" ? "dark-docs-builders-mobile.png" : "dark-docs-builders-desktop.png"),
  });

  await assertClean(bag, `${label} ui`);
  await context.close();

  const walletBag = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  const walletCtx = await browser.newContext({ viewport });
  const walletPage = await walletCtx.newPage();
  attachGuards(walletPage, walletBag);
  await installMockWallet(walletPage);
  await walletPage.goto(APP, { waitUntil: "networkidle" });
  await walletPage.getByRole("button", { name: "Connect Wallet" }).click();
  const detected = walletPage.getByRole("dialog", { name: "Connect Wallet" });
  await detected.waitFor();
  await detected.getByText("Detected").first().waitFor();
  await detected.getByRole("button", { name: "Connect MetaMask" }).click();
  await walletPage.getByText("OKB ·").waitFor();
  await walletPage.getByText("OKB ·").click();
  await walletPage.getByRole("dialog", { name: "Account" }).waitFor();
  await walletPage.getByRole("button", { name: "Copy address" }).waitFor();
  await walletPage.getByRole("link", { name: "OKX Explorer" }).waitFor();
  await walletPage.getByRole("button", { name: "Add / Switch to X Layer (196)" }).waitFor();
  await walletPage.getByRole("link", { name: "Go to Profile" }).waitFor();
  await walletPage.getByRole("button", { name: "Disconnect" }).waitFor();
  await assertNoOverflow(walletPage, `${label} account popover`);
  await clickTab(walletPage, "Launch");
  await walletPage.getByRole("button", { name: "Launch token" }).click();
  await walletPage.getByRole("status").waitFor();
  const launchStatus = (await walletPage.getByRole("status").textContent()) || "";
  if (!/Awaiting deployment/.test(launchStatus)) fail(`${label} connected launch status: ${launchStatus}`);
  await clickTab(walletPage, "Earn");
  await walletPage.getByRole("button", { name: "Claim creator fees" }).click();
  await walletPage.getByRole("status").getByText("Awaiting deployment.", { exact: true }).waitFor();
  await assertClean(walletBag, `${label} wallet`);
  await walletCtx.close();

  return { label, viewport, sections: SECTIONS.length };
}

const browser = await chromium.launch({ headless: true });
const results = [];
results.push(await runViewport(browser, { width: 390, height: 844 }, "mobile"));
results.push(await runViewport(browser, { width: 1280, height: 800 }, "desktop"));
await browser.close();
console.log(JSON.stringify({ ok: true, results }, null, 2));
