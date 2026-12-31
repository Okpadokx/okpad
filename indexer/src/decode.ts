/**
 * Decode raw RPC logs from the OKPad contracts into normalized indexer events.
 */
import { decodeEventLog, type Hex } from "viem";
import { EVENTS_BY_CONTRACT, legacyHolderDividendFactoryEvents } from "./eventAbis.js";
import { type ContractName } from "./config.js";
import { contractByAddress } from "./suites.js";
import type { RpcLog } from "./rpc.js";

export type EventArgs = Record<string, string | number | boolean>;

export interface IndexedEvent {
  /** txHash-logIndex, unique per log. */
  id: string;
  contract: ContractName;
  address: string;
  eventName: string;
  blockNumber: number;
  blockHash: string;
  transactionHash: string;
  transactionIndex: number;
  logIndex: number;
  args: EventArgs;
}

export interface DecodeOutcome {
  event: IndexedEvent | null;
  /** Set when the log came from an indexed contract but matched no known event. */
  unknownTopic?: string;
}

function normalizeValue(value: unknown): string | number | boolean {
  if (typeof value === "bigint") return value.toString(10);
  if (typeof value === "string") return value.startsWith("0x") && value.length === 42 ? value.toLowerCase() : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  return String(value);
}

export function decodeLog(log: RpcLog): DecodeOutcome {
  const contract = contractByAddress().get(log.address.toLowerCase());
  if (!contract) return { event: null };
  const abi = EVENTS_BY_CONTRACT[contract];
  let decoded: { eventName: string; args?: unknown };
  try {
    decoded = decodeEventLog({
      abi,
      data: log.data as Hex,
      topics: log.topics as [Hex, ...Hex[]],
      strict: false,
    });
  } catch {
    if (contract === "HolderDividendFactory") {
      try {
        decoded = decodeEventLog({
          abi: legacyHolderDividendFactoryEvents,
          data: log.data as Hex,
          topics: log.topics as [Hex, ...Hex[]],
          strict: false,
        });
      } catch {
        return { event: null, unknownTopic: log.topics[0] };
      }
    } else {
      return { event: null, unknownTopic: log.topics[0] };
    }
  }
  const args: EventArgs = {};
  const rawArgs = decoded.args;
  if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
    for (const [key, value] of Object.entries(rawArgs as Record<string, unknown>)) {
      args[key] = normalizeValue(value);
    }
  }
  const txHash = log.transactionHash.toLowerCase();
  const logIndex = Number(BigInt(log.logIndex));
  return {
    event: {
      id: txHash + "-" + logIndex,
      contract,
      address: log.address.toLowerCase(),
      eventName: decoded.eventName,
      blockNumber: Number(BigInt(log.blockNumber)),
      blockHash: log.blockHash.toLowerCase(),
      transactionHash: txHash,
      transactionIndex: Number(BigInt(log.transactionIndex)),
      logIndex,
      args,
    },
  };
}

export function compareEvents(a: IndexedEvent, b: IndexedEvent): number {
  if (a.blockNumber !== b.blockNumber) return a.blockNumber - b.blockNumber;
  if (a.transactionIndex !== b.transactionIndex) return a.transactionIndex - b.transactionIndex;
  return a.logIndex - b.logIndex;
}
