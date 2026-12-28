import { test } from "node:test";
import assert from "node:assert/strict";
import { toEventSelector } from "viem";
import { decodeLog } from "../src/decode.js";
import { EVENTS_BY_CONTRACT } from "../src/eventAbis.js";
import { CONTRACT_BY_ADDRESS } from "../src/config.js";
import { mainnetLogs } from "./helpers.js";

test("decodes every captured mainnet log with no unknown topics", () => {
  const names: Record<string, number> = {};
  for (const log of mainnetLogs()) {
    const { event, unknownTopic } = decodeLog(log);
    assert.equal(unknownTopic, undefined);
    assert.ok(event);
    names[event.contract + "." + event.eventName] = (names[event.contract + "." + event.eventName] ?? 0) + 1;
  }
  assert.equal(names["DirectLaunchFactory.TokenLaunched"], 6);
  assert.equal(names["DirectLaunchFactory.QuotedLaunch"], 6);
  assert.equal(names["DirectLaunchFactory.QuoteConfigured"], 32);
  assert.equal(names["LpLocker.PositionLocked"], 6);
  assert.equal(names["FeeRouter.FeeRouted"], 3);
  assert.equal(names["TaxRouter.TaxedBuy"], 1);
  assert.equal(names["TaxRouter.TaxedSell"], 2);
});

test("decodes TokenLaunched fields for OKTEST", () => {
  const log = mainnetLogs().find((l) => {
    const e = decodeLog(l).event;
    return e?.eventName === "TokenLaunched";
  })!;
  const event = decodeLog(log).event!;
  assert.equal(event.args.symbol, "OKTEST");
  assert.equal(event.args.name, "OKPad Test");
  assert.equal(event.args.token, "0x783140dddc0bca81ba0a293d5f0df47c379d2e3f");
  assert.equal(event.args.pool, "0xbdcf0003f88ce0a8a8ed4039f16a9fb4e7e57596");
  assert.equal(event.args.positionId, "97322");
  assert.equal(event.blockNumber, 79_646_762);
  assert.equal(event.id, event.transactionHash + "-" + event.logIndex);
});

test("event ABIs match the topic0 values observed on chain", () => {
  const known = new Set<string>();
  for (const [contract, abi] of Object.entries(EVENTS_BY_CONTRACT)) {
    for (const item of abi) {
      if (item.type !== "event") continue;
      known.add(contract + ":" + toEventSelector(item));
    }
  }
  for (const log of mainnetLogs()) {
    const contract = CONTRACT_BY_ADDRESS.get(log.address.toLowerCase());
    assert.ok(known.has(contract + ":" + log.topics[0]), "unknown topic " + log.topics[0]);
  }
});

test("ignores logs from contracts that are not indexed and flags unknown topics", () => {
  const base = mainnetLogs()[0]!;
  assert.equal(decodeLog({ ...base, address: "0x0000000000000000000000000000000000000001" }).event, null);
  const unknown = decodeLog({ ...base, topics: ["0x" + "12".repeat(32)] });
  assert.equal(unknown.event, null);
  assert.equal(unknown.unknownTopic, "0x" + "12".repeat(32));
});
