import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { encodeAbiParameters, encodeEventTopics, parseAbiItem } from "viem";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
const { findLaunchRange, getCreatorHoldings, readCreatorHoldings } = await import("../creatorHoldings.ts");
const { LAUNCHPAD_ADDRESS, DEPLOY_BLOCK } = await import("../config.ts");

const addr = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as `0x${string}`;

test("findLaunchRange closes in on the launch block in a few reads when block times are even", async () => {
  let reads = 0;
  const range = await findLaunchRange(async (b) => { reads += 1; return b; }, 7_654_321n, 0n, 20_000_000n);
  assert.ok(range && range.from <= 7_654_321n && range.to >= 7_654_321n && range.to - range.from <= 90n);
  assert.ok(reads <= 5, `${reads} reads`);
});

test("findLaunchRange stays bounded when block times are very uneven", async () => {
  let reads = 0;
  // Slow blocks first, then a long run of instant ones.
  const time = (b: bigint) => (b < 1_000n ? b * 1_000_000n : 1_000_000_000n + (b - 1_000n) / 50n);
  const target = time(15_000_000n);
  const range = await findLaunchRange(async (b) => { reads += 1; return time(b); }, target, 0n, 30_000_000n);
  assert.ok(range && time(range.from) < target && time(range.to) >= target);
  assert.ok(reads <= 30, `${reads} reads`);
  assert.equal(await findLaunchRange(async (b) => b, 500n, 0n, 100_000n, 90n, 3), null);
  assert.equal(await findLaunchRange(async (b) => b, 200_000n, 0n, 100_000n), null);
});

const BUY = parseAbiItem("event InitialBuy(address indexed token, address indexed buyer, uint256 okbIn, uint256 tokensOut)");

function fakeClient(token: `0x${string}`, options: { logs: boolean; buy: boolean }) {
  const calls = { getBlock: 0, getLogs: 0, receipt: 0, reads: 0 };
  const client = {
    getBlockNumber: async () => DEPLOY_BLOCK + 5_000_000n,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => { calls.getBlock += 1; return { timestamp: blockNumber }; },
    getLogs: async () => { calls.getLogs += 1; return options.logs ? [{ transactionHash: "0xabc" }] : []; },
    getTransactionReceipt: async () => {
      calls.receipt += 1;
      const topics = encodeEventTopics({ abi: [BUY], eventName: "InitialBuy", args: { token, buyer: addr(2) } });
      const data = encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [5n, 100n]);
      return { logs: options.buy ? [{ address: LAUNCHPAD_ADDRESS, topics, data }] : [] };
    },
    readContract: async ({ functionName }: { functionName: string }) => {
      calls.reads += 1;
      if (functionName === "getTokenInfo") return { creator: addr(2), createdAt: DEPLOY_BLOCK + 1_234_567n };
      return functionName === "totalSupply" ? 1_000n : 50n;
    },
  };
  return { calls, client: client as unknown as Parameters<typeof readCreatorHoldings>[0] };
}

test("a launch log that is not found means unknown, not zero", async () => {
  const { client } = fakeClient(addr(0x11), { logs: false, buy: false });
  const h = await readCreatorHoldings(client, addr(0x11));
  assert.equal(h.boughtAtLaunch, null);
  assert.equal(h.launchTxHash, null);
  assert.equal(h.currentBalance, "50");
});

test("a found launch without a buy is a real zero, and a buy is decoded", async () => {
  const none = await readCreatorHoldings(fakeClient(addr(0x12), { logs: true, buy: false }).client, addr(0x12));
  assert.equal(none.boughtAtLaunch, false);
  const some = await readCreatorHoldings(fakeClient(addr(0x13), { logs: true, buy: true }).client, addr(0x13));
  assert.deepEqual([some.boughtAtLaunch, some.launchBuyTokens, some.launchBuyPaid], [true, "100", "5"]);
});

test("visitors who arrive together share one set of reads, and the result is cached", async () => {
  const { calls, client } = fakeClient(addr(0x14), { logs: true, buy: true });
  await Promise.all([1, 2, 3].map(() => getCreatorHoldings(client, addr(0x14))));
  await getCreatorHoldings(client, addr(0x14));
  assert.equal(calls.getLogs, 1);
  assert.equal(calls.reads, 3);
  assert.ok(calls.getBlock <= 6, `${calls.getBlock} block reads`);
});
