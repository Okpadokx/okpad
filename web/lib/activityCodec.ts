import type { Address } from "viem";
import type { TradeTapeItem } from "./rpc";

export type ActivityTapeItem = {
  kind: "buy" | "sell";
  token: Address;
  trader: Address;
  okb: string;
  tokens: string;
  txHash: `0x${string}`;
  blockNumber: string;
  timestamp: number;
  volumeUsd: number;
  quoteSymbol: string;
};

export type ActivityTrader = { address: string; volumeUsd: number };

export type PublicActivity = {
  chainKey: "mainnet" | "testnet";
  tape: ActivityTapeItem[];
  traders: ActivityTrader[];
};

export function tapeFromJson(item: ActivityTapeItem): TradeTapeItem {
  return {
    kind: item.kind,
    token: item.token,
    trader: item.trader,
    okb: BigInt(item.okb || "0"),
    tokens: BigInt(item.tokens || "0"),
    txHash: item.txHash,
    blockNumber: BigInt(item.blockNumber || "0"),
    timestamp: item.timestamp,
    volumeUsd: item.volumeUsd,
    quoteSymbol: item.quoteSymbol,
  };
}
