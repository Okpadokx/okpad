import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const APP = process.env.E2E_APP_URL || "http://localhost:3000";
const ARTIFACTS = "/opt/cursor/artifacts";
fs.mkdirSync(ARTIFACTS, { recursive: true });

const SECTIONS = [
  "Introduction and architecture",
  "Quickstart",
  "Launch and trade tokens on X Layer",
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
    return { scroll: Math.max(doc.scrollWidth, document.body.scrollWidth), client: doc.clientWidth };
  });
  if (overflow.scroll > overflow.client + 1) {
    fail(`${label} horizontal overflow ${overflow.scroll} > ${overflow.client}`);
  }
}

async function assertNoStatusDots(page, label) {
  const hits = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll("span, i, div, em")];
    return nodes
      .filter((el) => {
        const cls = typeof el.className === "string" ? el.className : "";
        if (/\bh-1\.5\b/.test(cls) && /\bw-1\.5\b/.test(cls) && /\brounded-full\b/.test(cls)) return true;
        if (/\bh-2\b/.test(cls) && /\bw-2\b/.test(cls) && /\brounded-full\b/.test(cls)) return true;
        const text = (el.textContent || "").trim();
        return text === "●" || text === "•";
      })
      .map((el) => el.className || el.textContent);
  });
  if (hits.length) fail(`${label} still has status indicator dots: ${hits.join(" | ")}`);
  const body = await page.locator("body").innerText();
  if (body.includes("●")) fail(`${label} body still shows a status dot character`);
}

function boxesOverlap(a, b) {
  return !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
}

async function assertDiscoveryCards(page, label) {
  const cards = page.getByTestId("token-card");
  const count = await cards.count();
  if (count < 1) fail(`${label} missing discovery cards`);
  for (let i = 0; i < count; i += 1) {
    const card = cards.nth(i);
    const liquidity = ((await card.getByTestId("token-liquidity").innerText()) || "").replace(/\s+/g, " ");
    if (/\dE\b/.test(liquidity) || /\d+\.\d+E/.test(liquidity)) {
      fail(`${label} liquidity still uses E suffix: ${liquidity}`);
    }
    if (label === "mobile") {
      const ticker = await card.getByTestId("token-ticker").boundingBox();
      const trade = await card.getByTestId("token-trade").boundingBox();
      if (!ticker || !trade) fail(`${label} discovery card missing ticker or Trade box`);
      if (boxesOverlap(ticker, trade)) {
        fail(`${label} Trade overlaps ticker: ticker=${JSON.stringify(ticker)} trade=${JSON.stringify(trade)}`);
      }
    }
  }
}

async function assertExternalLink(page, name, href, label) {
  const link = page.getByRole("link", { name, exact: true }).filter({ visible: true }).first();
  await link.waitFor();
  const actualHref = await link.getAttribute("href");
  const target = await link.getAttribute("target");
  const rel = await link.getAttribute("rel");
  if (actualHref !== href) fail(`${label} ${name} href ${actualHref}`);
  if (target !== "_blank") fail(`${label} ${name} target ${target}`);
  if (!rel || !rel.includes("noopener") || !rel.includes("noreferrer")) fail(`${label} ${name} rel ${rel}`);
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
    const listeners = { accountsChanged: [], chainChanged: [] };
    const state = {
      account: localStorage.getItem("okpad.e2e.account") || cfg.account,
      chainId: cfg.chainId,
      authorized: localStorage.getItem("okpad.e2e.authorized") === "1",
      rejectConnect: Boolean(cfg.rejectConnect),
      rejectSwitch: Boolean(cfg.rejectSwitch),
      requestAccounts: 0,
      ethAccounts: 0,
    };
    const emit = (event, payload) => {
      for (const handler of listeners[event] || []) handler(payload);
    };
    const provider = {
      isMetaMask: true,
      request: async ({ method, params }) => {
        if (method === "eth_chainId") return state.chainId;
        if (method === "eth_accounts") {
          state.ethAccounts += 1;
          return state.authorized ? [state.account] : [];
        }
        if (method === "eth_requestAccounts") {
          state.requestAccounts += 1;
          if (state.rejectConnect) {
            const err = new Error("User rejected the request.");
            err.code = 4001;
            throw err;
          }
          state.authorized = true;
          localStorage.setItem("okpad.e2e.authorized", "1");
          return [state.account];
        }
        if (method === "wallet_switchEthereumChain") {
          if (state.rejectSwitch) {
            const err = new Error("User rejected the request.");
            err.code = 4001;
            throw err;
          }
          state.chainId = params[0].chainId;
          emit("chainChanged", state.chainId);
          return null;
        }
        if (method === "wallet_addEthereumChain") return null;
        if (method === "personal_sign") return "0x" + "11".repeat(65);
        if (method === "eth_getBalance") return "0x0";
        throw new Error(`unsupported ${method}`);
      },
      on: (event, handler) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(handler);
      },
      removeListener: (event, handler) => {
        listeners[event] = (listeners[event] || []).filter((item) => item !== handler);
      },
      off: (event, handler) => {
        listeners[event] = (listeners[event] || []).filter((item) => item !== handler);
      },
    };
    window.ethereum = provider;
    window.__okpadMock = {
      state,
      setAccount(next) {
        state.account = next;
        if (next) localStorage.setItem("okpad.e2e.account", next);
        else localStorage.removeItem("okpad.e2e.account");
        emit("accountsChanged", next ? [next] : []);
      },
      setChain(next) {
        state.chainId = next;
        emit("chainChanged", next);
      },
      listenerCount() {
        return (listeners.accountsChanged || []).length + (listeners.chainChanged || []).length;
      },
    };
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
  }, {
    account: options.account || SAMPLE,
    chainId: options.chainId || "0xc4",
    rejectConnect: Boolean(options.rejectConnect),
    rejectSwitch: Boolean(options.rejectSwitch),
  });
}

const DOWNLOAD_HOST = /metamask\.io|rabby\.io|phantom\.app|coinbase\.com\/wallet|chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org|microsoftedge\.microsoft\.com\/addons/i;

async function assertPrivyConnect(page, label) {
  const popups = [];
  const onPopup = (popup) => popups.push(popup);
  page.on("popup", onPopup);
  const before = page.url();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByText("Connect to OKPad").waitFor({ timeout: 20000 });
  await page.getByText("Log in with email or socials").waitFor();
  await page.getByText("I have a passkey").waitFor();
  await page.getByText("MetaMask", { exact: true }).waitFor();
  await page.waitForTimeout(800);
  const after = page.url();
  if (new URL(after).origin !== new URL(before).origin) fail(`${label} Connect redirected away from the app: ${after}`);
  if (DOWNLOAD_HOST.test(after)) fail(`${label} Connect redirected to a wallet download page: ${after}`);
  for (const popup of popups) {
    const popupUrl = popup.url();
    if (DOWNLOAD_HOST.test(popupUrl)) fail(`${label} Connect opened a wallet download page: ${popupUrl}`);
  }
  const body = await page.locator("body").innerText();
  if (/Download MetaMask|Install MetaMask|Download Rabby|Install Rabby/i.test(body)) {
    fail(`${label} Connect showed a wallet download prompt`);
  }
  const modalText = body;
  await assertNoOverflow(page, `${label} privy modal`);
  page.off("popup", onPopup);
  return modalText;
}

async function runViewport(browser, viewport, label) {
  const bag = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(90000);
  attachGuards(page, bag);
  await page.addInitScript(() => {
    window.__okpadAwaiting = 0;
    const scan = () => {
      const text = document.body ? document.body.innerText : "";
      if (text.includes("Awaiting deployment")) window.__okpadAwaiting += 1;
    };
    const start = () => {
      scan();
      new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    };
    if (document.documentElement) start();
    else document.addEventListener("DOMContentLoaded", start);
  });

  const homeStarted = Date.now();
  await page.goto(APP, { waitUntil: "domcontentloaded" });
  await page.getByText("OKPad").first().waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Launch Token" }).first().waitFor();
  await page.getByText("OKTEST").first().waitFor();
  await page.getByText("Tokens Launched").waitFor();
  const launchedText = await page.locator("body").innerText();
  const launchedMatch = launchedText.match(/Tokens Launched\s+(\d+)/i);
  if (!launchedMatch || Number(launchedMatch[1]) < 1) fail(`${label} Tokens Launched stayed at ${launchedMatch ? launchedMatch[1] : "missing"}`);
  const awaitingHits = await page.evaluate(() => window.__okpadAwaiting || 0);
  if (awaitingHits) fail(`${label} homepage flashed Awaiting deployment`);
  if (launchedText.includes("Awaiting deployment")) fail(`${label} homepage still shows Awaiting deployment`);
  const homeMs = Date.now() - homeStarted;
  if (homeMs > 2000) fail(`${label} homepage data took ${homeMs}ms`);
  console.log(`${label} homepage ${homeMs}ms`);
  if (launchedText.includes("70% Creator") || launchedText.includes("10% Treasury") || launchedText.includes("20% Buyback")) {
    fail(`${label} homepage shows the fee-split bar`);
  }
  if (/\d+e[+-]\d+/i.test(launchedText)) fail(`${label} homepage shows scientific notation`);
  if (!/Price[\s\S]{0,48}\$[0-9]/.test(launchedText)) fail(`${label} homepage missing live USD price`);
  if (!/Market cap[\s\S]{0,48}\$[0-9]/i.test(launchedText)) fail(`${label} homepage missing live USD market cap`);
  if (/\dE\b/.test(launchedText) || /\d+\.\d+E/.test(launchedText)) fail(`${label} homepage liquidity still uses E suffix`);
  await assertNoStatusDots(page, `${label} explore`);
  await assertDiscoveryCards(page, label);
  await assertExternalLink(page, "Star on GitHub", "https://github.com/Okpadokx/okpad", `${label} navbar`);
  const tapeRows = page.getByTestId("trade-tape-row");
  const tapeCount = await tapeRows.count();
  if (tapeCount === 0) {
    const source = fs.readFileSync(new URL("../components/LaunchApp.tsx", import.meta.url), "utf8");
    if (!source.includes("flex flex-wrap items-center gap-1.5") || !source.includes('<span className="text-mute">·</span>')) {
      fail(`${label} trade tape separator markup missing`);
    }
    console.log(`${label} trade tape idle; separator markup present`);
  } else {
    for (let i = 0; i < tapeCount; i += 1) {
      const rowText = await tapeRows.nth(i).innerText();
      if (!rowText.includes("·")) fail(`${label} trade tape row missing separator: ${rowText}`);
      if (/0x[a-fA-F0-9]+\.\.\.[a-fA-F0-9]+0x/i.test(rowText.replace(/\s+/g, ""))) fail(`${label} trade tape mashed trader and tx: ${rowText}`);
    }
    console.log(`${label} trade tape rows ${tapeCount}`);
  }
  await page.getByText("Quote Pairs").waitFor();
  const quotePairsText = await page.locator("body").innerText();
  const quotePairsMatch = quotePairsText.match(/Quote Pairs\s+(\d+)/i);
  if (!quotePairsMatch || Number(quotePairsMatch[1]) !== 32) {
    fail(`${label} Quote Pairs stayed at ${quotePairsMatch ? quotePairsMatch[1] : "missing"}`);
  }
  await page.getByText("Fees Collected").waitFor();
  await page.getByText("Buyback Reserve").waitFor();
  await page.getByRole("button", { name: "Launch Token" }).waitFor();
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
    await bottom.getByRole("button", { name: "Claim", exact: true }).waitFor();
    await bottom.getByRole("link", { name: "Profile" }).waitFor();
    if ((await bottom.getByRole("button", { name: "Burn", exact: true }).count()) > 0) fail("mobile bottom nav still has Burn");
    await page.getByLabel("Quick links").getByRole("button", { name: "Burn", exact: true }).waitFor();
    await page.getByLabel("Quick links").getByRole("link", { name: "Leaderboard" }).waitFor();
    await page.getByLabel("Quick links").getByRole("link", { name: "Docs" }).waitFor();
    if ((await page.getByLabel("Quick links").getByRole("link", { name: "Profile" }).count()) > 0) {
      fail("mobile quick links still group Profile with Docs");
    }
  }
  await assertExternalLink(page, "@okpadfamily", "https://x.com/okpadfamily", `${label} footer`);
  await assertExternalLink(page, "GitHub", "https://github.com/Okpadokx/okpad", `${label} footer`);
  await assertNoOverflow(page, `${label} explore`);
  if (label === "mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS, "v1-explore-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "nav-polish-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "dark-explore-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "overhaul-home-mobile.png"), fullPage: true });
  } else {
    await page.screenshot({ path: path.join(ARTIFACTS, "dark-explore-desktop.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "overhaul-home-desktop.png"), fullPage: true });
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

  const network = page.getByLabel("Network");
  if ((await network.inputValue()) !== "mainnet") fail(`${label} default chain is not mainnet 196`);

  await assertPrivyConnect(page, `${label} connect`);
  await page.screenshot({
    path: path.join(ARTIFACTS, label === "mobile" ? "privy-connect-mobile.png" : "privy-connect-desktop.png"),
  });
  await page.keyboard.press("Escape");
  await page.locator('iframe[src*="privy"]').first().waitFor({ state: "hidden", timeout: 8000 }).catch(() => {});
  if (new URL(page.url()).origin !== new URL(APP).origin) fail(`${label} closing Privy left the app`);

  await clickTab(page, "Launch");
  await page.getByRole("button", { name: "Launch token" }).waitFor();
  await page.getByText("Pair With").waitFor();
  await page.getByRole("button", { name: "OKB", exact: true }).waitFor();
  await page.getByRole("button", { name: "USDC", exact: true }).waitFor();
  await page.getByText("Creator fee recipient (optional)").waitFor();
  await page.getByPlaceholder("0x... X Layer wallet address").waitFor();
  await page.getByText("Wallet address (0x...) that receives the creator fees. Leave blank to use your connected wallet.").waitFor();
  await page.getByRole("switch", { name: "Send 100% of Creator Fees to Token Holders" }).waitFor();
  await page.getByRole("switch", { name: "Send 100% of Creator Fees to Token Holders" }).click();
  await page.getByText("Fee sharing: 100% of creator fees go to holders automatically, just for holding.").first().waitFor();
  if ((await page.getByPlaceholder("0x... X Layer wallet address").count()) > 0) {
    fail(`${label} holder dividends toggle did not replace the creator fee recipient field`);
  }
  await page.getByRole("switch", { name: "Send 100% of Creator Fees to Token Holders" }).click();
  await page.getByPlaceholder("0x... X Layer wallet address").waitFor();
  await page.getByRole("button", { name: "Tax 0%" }).waitFor();
  await page.getByRole("button", { name: "Tax 1%" }).waitFor();
  await page.getByRole("button", { name: "Tax 2%" }).waitFor();
  await page.getByRole("button", { name: "Tax 3%" }).waitFor();
  await page.getByRole("button", { name: "Tax 4%" }).waitFor();
  await page.getByRole("button", { name: "Tax 5%" }).waitFor();
  await page.getByLabel("Tax", { exact: true }).waitFor();
  await page.getByText("Blue-Chips").waitFor();
  await page.getByText("Stables").waitFor();
  await page.getByText("Wrapped Equities").waitFor();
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
  const usdPreset = /^~\$[0-9,]+(?:\.[1-9])?[kM]?$/;
  const presetButtons = page.getByTestId("launch-preset");
  for (let i = 0; i < 3; i++) {
    await presetButtons.nth(i).filter({ hasText: usdPreset }).waitFor();
  }
  const presetLabels = await presetButtons.allInnerTexts();
  if (presetLabels.length < 3) fail(label + " launch presets missing");
  for (const preset of presetLabels) {
    if (preset.includes("~$0")) fail(label + " launch preset still shows zero MC: " + preset);
    if (!usdPreset.test(preset.trim())) {
      fail(label + " launch preset should show only live USD MC: " + preset);
    }
  }
  const summaryMc = page.getByText("Starting MC", { exact: true }).locator("xpath=following-sibling::div[1]");
  if ((await summaryMc.innerText()).trim() !== presetLabels[0].trim()) {
    fail(label + " launch summary starting MC does not match selected preset");
  }
  const launchPreview = await page.locator("body").innerText();
  if (launchPreview.includes("~$0 MC")) fail(`${label} launch still shows ~$0 MC`);
  await assertNoStatusDots(page, `${label} launch`);
  await page.getByRole("button", { name: "USDC", exact: true }).click();
  await page.getByText("USDC · 1%", { exact: true }).waitFor();
  for (let i = 0; i < 3; i++) {
    await presetButtons.nth(i).filter({ hasText: usdPreset }).waitFor();
  }
  await page.getByRole("button", { name: "USDG", exact: true }).waitFor();
  await page.getByRole("button", { name: "USDT0", exact: true }).waitFor();
  await page.getByRole("button", { name: "xBTC", exact: true }).waitFor();
  await page.getByRole("button", { name: "xETH", exact: true }).waitFor();
  await page.getByRole("button", { name: "xSOL", exact: true }).waitFor();
  await page.getByRole("button", { name: /QQQ · wQQQx/ }).waitFor();
  await page.getByRole("button", { name: /BABA · wBABAx/ }).waitFor();
  await page.getByRole("button", { name: /NVDA · wNVDAx/ }).click();
  await page.getByText("wNVDAx · 1%", { exact: true }).waitFor();
  for (let i = 0; i < 3; i++) {
    await presetButtons.nth(i).filter({ hasText: usdPreset }).waitFor();
  }
  const stockLabels = await presetButtons.allInnerTexts();
  if (stockLabels.length < 3 || stockLabels.some((text) => !usdPreset.test(text.trim()))) fail(label + " stock presets should show only USD MC: " + stockLabels.join(", "));
  await page.getByRole("button", { name: "OKB", exact: true }).click();
  const launchAfterQuotes = await page.locator("body").innerText();
  if (launchAfterQuotes.includes("Fee split on collected pool fees") || launchAfterQuotes.includes("70% Creator") || launchAfterQuotes.includes("20% Buyback & Burn") || launchAfterQuotes.includes("10% Treasury") || launchAfterQuotes.includes("20% Buyback")) {
    fail(`${label} launch still shows the fee-split card`);
  }
  await assertNoOverflow(page, `${label} launch`);
  if (label === "mobile") {
    await assertAboveBottomNav(page, page.getByPlaceholder("0x... X Layer wallet address"), `${label} fee recipient`);
    await assertAboveBottomNav(page, page.getByText("Wallet address (0x...) that receives the creator fees. Leave blank to use your connected wallet."), `${label} fee helper`);
    await assertAboveBottomNav(page, page.getByRole("button", { name: "Launch token" }), `${label} launch button`);
    await page.getByPlaceholder("0x... X Layer wallet address").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(ARTIFACTS, "launch-ux-fixes-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "v1-launch-quotes-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "dark-launch-mobile.png"), fullPage: true });
    await page.screenshot({ path: path.join(ARTIFACTS, "overhaul-launch-mobile.png"), fullPage: true });
  } else {
    await page.screenshot({ path: path.join(ARTIFACTS, "overhaul-launch-desktop.png"), fullPage: true });
  }

  await clickTab(page, "Trade");
  await page.getByTestId("trade-submit").filter({ hasText: /^Buy / }).waitFor();
  await page.getByText("Pool fee: 1%", { exact: true }).waitFor();
  const slippageGroup = page.getByRole("group", { name: "Slippage" });
  const slippageLabels = await slippageGroup.getByRole("button").allInnerTexts();
  if (JSON.stringify(slippageLabels) !== JSON.stringify(["0.5%", "1%", "2%"])) fail(label + " unexpected slippage options: " + slippageLabels.join(", "));
  await slippageGroup.getByRole("button", { name: "0.5%", exact: true }).click();
  if (await slippageGroup.getByRole("button", { name: "0.5%", exact: true }).getAttribute("aria-pressed") !== "true") fail(label + " slippage selection failed");
  await slippageGroup.getByRole("button", { name: "1%", exact: true }).click();
  const tradeText = await page.locator("body").innerText();
  if (tradeText.includes("70% creator / 10% treasury / 20% buyback") || tradeText.includes("Fee split")) {
    fail(`${label} trade still shows the fee-split breakdown`);
  }
  await assertNoOverflow(page, `${label} trade`);
  if (label === "mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS, "dark-trade-mobile.png"), fullPage: true });
  }

  await clickTab(page, "Claim");
  await page.getByRole("button", { name: "Collect pool fees" }).waitFor();
  await page.getByRole("button", { name: "Claim creator fees" }).waitFor();
  await page.getByRole("button", { name: "Claim creator fees" }).click();
  await page.getByRole("status").waitFor();
  const earnStatus = (await page.getByRole("status").textContent()) || "";
  if (!/Connect a wallet/.test(earnStatus)) fail(`${label} earn preflight status: ${earnStatus}`);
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
  if (!/Connect a wallet/.test(burnStatus)) fail(`${label} burn preflight status: ${burnStatus}`);
  await page.getByText("Main Platform Token: Unset (no official token deployed).").waitFor();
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

  const liveToken = "0x783140dddc0bca81ba0a293d5f0df47c379d2e3f";
  const tokenStarted = Date.now();
  await page.goto(`${APP}/token/${liveToken}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: /OKPad Test/ }).waitFor();
  await page.getByLabel("Trust and safety").waitFor();
  await page.getByText("Market cap").waitFor();
  await page.getByText("Price", { exact: true }).waitFor();
  await page.getByText("LP NFT #97322").waitFor();
  if (await page.getByText("Reading token.").count()) fail(`${label} token page stuck on Reading token.`);
  const tokenText = await page.locator("body").innerText();
  if (!tokenText.includes("LP Locked Forever · LP NFT #97322")) fail(`${label} token page missing locked LP NFT ID`);
  if (tokenText.includes("Awaiting deployment")) fail(`${label} token page shows Awaiting deployment`);
  if (/\d+e[+-]\d+/i.test(tokenText)) fail(`${label} token page shows scientific notation`);
  if (!/Price[\s\S]{0,48}\$[0-9]/.test(tokenText)) fail(`${label} token page missing live USD price`);
  if (!/Market cap[\s\S]{0,48}\$[0-9]/i.test(tokenText)) fail(`${label} token page missing live USD market cap`);
  await assertNoStatusDots(page, `${label} token`);
  await assertExternalLink(page, "Star on GitHub", "https://github.com/Okpadokx/okpad", `${label} token navbar`);
  await assertExternalLink(page, "GitHub", "https://github.com/Okpadokx/okpad", `${label} token footer`);
  const tokenMs = Date.now() - tokenStarted;
  if (tokenMs > 2000) fail(`${label} token page data took ${tokenMs}ms`);
  console.log(`${label} token ${tokenMs}ms`);
  await assertNoOverflow(page, `${label} live token`);
  await page.screenshot({
    path: path.join(ARTIFACTS, label === "mobile" ? "live-oktest-lp-mobile.png" : "live-oktest-lp-desktop.png"),
    fullPage: true,
  });
  await page.screenshot({
    path: path.join(ARTIFACTS, label === "mobile" ? "overhaul-token-mobile.png" : "overhaul-token-desktop.png"),
    fullPage: true,
  });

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
  const leaderboardText = await page.locator("body").innerText();
  if (/Awaiting deployment/.test(leaderboardText)) fail(`${label} leaderboard still awaiting deployment`);
  await assertNoOverflow(page, `${label} leaderboard`);

  await page.goto(`${APP}/docs`, { waitUntil: "networkidle" });
  await page.getByText("OKPad docs").waitFor();
  await assertExternalLink(page, "@okpadfamily", "https://x.com/okpadfamily", `${label} docs`);
  await assertExternalLink(page, "GitHub", "https://github.com/Okpadokx/okpad", `${label} docs`);
  for (const title of SECTIONS) {
    await page.getByRole("heading", { name: title }).waitFor();
  }
  const docsText = await page.locator("body").innerText();
  if (!docsText.includes("70%") || !docsText.includes("10% to the platform treasury") || !docsText.includes("20% to buy back")) {
    fail(`${label} docs missing 70/10/20 split`);
  }
  await assertNoStatusDots(page, `${label} docs`);
  await page.getByText("70% Creator", { exact: true }).waitFor();
  await page.getByText("10% Treasury", { exact: true }).waitFor();
  await page.getByText("20% Buyback", { exact: true }).waitFor();
  await assertExternalLink(page, "Star on GitHub", "https://github.com/Okpadokx/okpad", `${label} docs navbar`);
  if (/extra tax/i.test(docsText) || docsText.includes("Fee / Tax") || docsText.includes("Fee/Tax")) {
    fail(`${label} docs still has extra tax or Fee/Tax wording`);
  }
  await page.getByRole("heading", { name: "Bigger Picture & Vision" }).waitFor();
  const vision = await page.locator("#vision").innerText();
  if (!vision.includes("196")) fail(`${label} docs vision missing chain 196`);
  if (!vision.includes("Unset (no official token deployed)")) fail(`${label} docs vision missing Unset`);
  const contracts = await page.locator("#contracts").innerText();
  for (const address of [
    "0xCF454931D8f6BF6Cc13dBfFf85FF1Fc320319529",
    "0x029e47A8358A689a7935A9C4aD0Ecf54a5b0076a",
    "0x07FB4Ce7d8C3Cc34c3B048D4122E86a173f8D060",
    "0xA4e37dB99444ddA262E6F3cEB5a075B3ac1BD621",
    "0x3679a78B588e75877017875Da74ea62ea966239A",
    "0x783140DdDC0BCA81Ba0a293D5f0DF47C379D2E3F",
    "0x874383527c3d2a4284F0CeC661631B8ef2452661",
    "0xFA7d22B5df7Da9250552715D381dcBd3F4710a33",
  ]) {
    if (!contracts.toLowerCase().includes(address.toLowerCase())) fail(`${label} docs missing ${address}`);
    const href = `https://www.okx.com/web3/explorer/xlayer/address/${address}`.toLowerCase();
    const hasExplorer = await page.locator("#contracts a").evaluateAll(
      (nodes, target) => nodes.some((node) => (node.getAttribute("href") || "").toLowerCase() === target),
      href,
    );
    if (!hasExplorer) fail(`${label} docs explorer missing ${href}`);
  }
  if (!contracts.includes("Unset (no official token deployed)")) fail(`${label} docs main token not marked unset`);
  if (/Awaiting deployment/.test(contracts)) fail(`${label} docs contracts still awaiting deployment`);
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
  walletPage.setDefaultNavigationTimeout(90000);
  attachGuards(walletPage, walletBag);
  await walletPage.goto(APP, { waitUntil: "networkidle" });
  await assertPrivyConnect(walletPage, `${label} privy`);
  await assertClean(walletBag, `${label} privy`);
  await walletCtx.close();

  return { label, viewport, sections: SECTIONS.length };
}

async function assertSnapshotApis() {
  const cache = "public, s-maxage=5, stale-while-revalidate=30";
  for (const path of ["/api/snapshot", "/api/token/0x783140dddc0bca81ba0a293d5f0df47c379d2e3f"]) {
    const coldStarted = Date.now();
    const cold = await fetch(`${APP}${path}`);
    const coldMs = Date.now() - coldStarted;
    if (cold.status !== 200) fail(`${path} status ${cold.status}`);
    if (cold.headers.get("cache-control") !== cache) fail(`${path} cache-control ${cold.headers.get("cache-control")}`);
    const warmStarted = Date.now();
    const warm = await fetch(`${APP}${path}`);
    const warmMs = Date.now() - warmStarted;
    if (warm.status !== 200) fail(`${path} warm status ${warm.status}`);
    const raw = await warm.text();
    if (/\d+e[+-]\d+/i.test(raw)) fail(`${path} JSON shows scientific notation`);
    const body = JSON.parse(raw);
    if (path === "/api/snapshot") {
      if (!body.tokens?.length) fail("snapshot missing tokens");
      const oktest = body.tokens.find((token) => String(token.symbol).toUpperCase() === "OKTEST");
      if (!oktest) fail("snapshot missing OKTEST");
      if (String(oktest.lpNftTokenId || oktest.positionId) !== "97322") fail(`snapshot OKTEST LP NFT ${oktest.lpNftTokenId || oktest.positionId}`);
      if (!(Number(oktest.priceUsd) > 0) || !(Number(oktest.marketCapUsd) > 0) || !(Number(oktest.quoteUsd) > 0)) {
        fail(`snapshot OKTEST missing live USD price ${oktest.priceUsd} mc ${oktest.marketCapUsd} quote ${oktest.quoteUsd}`);
      }
      if (!body.quoteUsdPrices || !(Number(body.quoteUsdPrices.OKB) > 0)) {
        fail(`snapshot missing live quoteUsdPrices.OKB ${body.quoteUsdPrices && body.quoteUsdPrices.OKB}`);
      }
    } else if (!body.token || String(body.token.symbol).toUpperCase() !== "OKTEST") {
      fail("token api missing OKTEST");
    } else if (String(body.token.lpNftTokenId || body.token.positionId) !== "97322") {
      fail(`token api LP NFT ${body.token.lpNftTokenId || body.token.positionId}`);
    } else if (!(Number(body.token.priceUsd) > 0) || !(Number(body.token.marketCapUsd) > 0)) {
      fail(`token api missing live USD price ${body.token.priceUsd} mc ${body.token.marketCapUsd}`);
    }
    const burstStarted = Date.now();
    const burst = await Promise.all(Array.from({ length: 8 }, () => fetch(`${APP}${path}`)));
    const burstMs = Date.now() - burstStarted;
    if (burst.some((res) => res.status !== 200)) fail(`${path} coalesced burst failed`);
    console.log(`${path} cold ${coldMs}ms warm ${warmMs}ms coalesced ${burstMs}ms`);
  }
}

await assertSnapshotApis();

const browser = await chromium.launch({ headless: true });
const results = [];
results.push(await runViewport(browser, { width: 390, height: 844 }, "mobile"));
results.push(await runViewport(browser, { width: 1280, height: 800 }, "desktop"));
await browser.close();
console.log(JSON.stringify({ ok: true, results }, null, 2));
