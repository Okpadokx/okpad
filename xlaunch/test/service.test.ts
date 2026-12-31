import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { impersonationProblem, rateLimitProblem, tickerProblem } from "../src/checks.js";
import { claimMessage, linkWallet } from "../src/claims.js";
import { parseLaunchMention } from "../src/parse.js";
import { handleMention } from "../src/service.js";
import { emptyStore } from "../src/store.js";
import { noteSpend, spendProblem } from "../src/spend.js";
import { canEnableXLaunch, DAILY_SPEND_CAP_WEI, LAUNCH_COST_WEI } from "../src/config.js";
import { mockXClient } from "../src/xapi.js";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;
const account = privateKeyToAccount(KEY);

test("parses a launch mention and keeps an optional image", () => {
  assert.deepEqual(parseLaunchMention("@okpadfamily launch Night Market NIGHT"), {
    name: "Night Market",
    symbol: "NIGHT",
    imageUrl: undefined,
  });
  assert.equal(parseLaunchMention("hello") , null);
  assert.equal(parseLaunchMention("@okpadfamily launch NIGHT"), null);
});

test("rejects bad tickers, impersonation, and look-alike well-known coins", () => {
  assert.equal(tickerProblem("NIGHT"), null);
  assert.ok(tickerProblem("TOO_LONG_TICKER"));
  assert.ok(impersonationProblem("OKPad", "OKP"));
  assert.ok(impersonationProblem("Bitcoin", "BTC"));
  assert.equal(impersonationProblem("Night Market", "NIGHT"), null);
});

test("rate limit blocks a second launch in the same hour", () => {
  const now = Date.now();
  assert.equal(rateLimitProblem({ hour: [now], day: [now] }, now + 1000), "This X account already launched in the last hour.");
});

test("when the switch is off, a mention does not launch or reply", async () => {
  const x = mockXClient();
  const store = emptyStore();
  const result = await handleMention(
    { id: "1", authorId: "u1", text: "@okpadfamily launch Night Market NIGHT" },
    {
      x,
      store,
      rpcUrl: "http://127.0.0.1:1",
      privateKey: KEY,
      feeWallet: account.address,
      enabled: false,
      launch: async () => {
        throw new Error("launch should not run");
      },
    },
  );
  assert.equal(result.status, "ignored");
  assert.equal(x.replies.length, 0);
});

test("a mocked mention launches through the injected launcher and replies with the trade link", async () => {
  const x = mockXClient();
  const store = emptyStore();
  const token = "0x1111111111111111111111111111111111110C0C";
  const result = await handleMention(
    { id: "2", authorId: "u2", text: "@okpadfamily launch Night Market NIGHT", imageUrl: "https://example.com/a.png" },
    {
      x,
      store,
      rpcUrl: "http://127.0.0.1:1",
      privateKey: KEY,
      feeWallet: account.address,
      enabled: true,
      launch: async (input) => {
        assert.equal(input.name, "Night Market");
        assert.equal(input.symbol, "NIGHT");
        assert.equal(input.imageUrl, "https://example.com/a.png");
        return { token, salt: ("0x" + "11".repeat(32)) as `0x${string}`, hash: ("0x" + "22".repeat(32)) as `0x${string}` };
      },
    },
  );
  assert.equal(result.status, "launched");
  assert.equal(x.replies.length, 1);
  assert.match(x.replies[0]!.text, /0x1111111111111111111111111111111111110C0C/);
  assert.match(x.replies[0]!.text, /https:\/\/okpad.family\/token\//);
  assert.equal(store.claims[0]?.wallet, null);
});

test("a signed message links a wallet to the pending claim", async () => {
  const store = emptyStore();
  store.claims.push({
    token: "0x1111111111111111111111111111111111110C0C",
    xUserId: "u2",
    postId: "2",
    name: "Night Market",
    symbol: "NIGHT",
    wallet: null,
    paidWei: "0",
  });
  const issuedAt = Date.now();
  const signature = await account.signMessage({ message: claimMessage("u2", account.address, issuedAt) });
  const linked = await linkWallet(store, { xUserId: "u2", wallet: account.address, signature, issuedAt });
  assert.equal(linked.ok, true);
  assert.equal(store.claims[0]?.wallet?.toLowerCase(), account.address.toLowerCase());
});

test("the daily spend cap blocks another launch", () => {
  const store = emptyStore();
  const launches = Number(DAILY_SPEND_CAP_WEI / LAUNCH_COST_WEI);
  for (let i = 0; i < launches; i++) noteSpend(store);
  assert.equal(spendProblem(store), "The launcher wallet reached its daily spend cap.");
});

test("the X mock records replies and never needs credentials", async () => {
  const x = mockXClient([{ id: "9", authorId: "u9", text: "gm" }]);
  assert.equal((await x.listMentions()).length, 1);
  await x.reply("9", "no");
  assert.deepEqual(x.replies, [{ postId: "9", text: "no" }]);
});

test("requesting X launches cannot bypass missing claim storage", () => {
  assert.equal(canEnableXLaunch(false), false);
  assert.equal(canEnableXLaunch(true), false);
});
