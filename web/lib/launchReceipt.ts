import { parseEventLogs, type Address, type Log } from "viem";
import { launchpadAbi } from "./abi.ts";
import { LAUNCHPAD_ADDRESS } from "./config.ts";
import { parseMetadata } from "./metadata.ts";

/** The token a confirmed launch created, read from the launchpad's own event. Null if the event isn't there. */
export function readLaunchedToken(
  receipt: { logs: readonly Log[] },
  launchpad: string = LAUNCHPAD_ADDRESS,
): { address: Address; name: string; symbol: string; image: string } | null {
  const events = parseEventLogs({ abi: launchpadAbi, eventName: "TokenLaunched", logs: [...receipt.logs] });
  const event = events.find((item) => item.address.toLowerCase() === launchpad.toLowerCase());
  if (!event) return null;
  const { token, name, symbol, metadataURI } = event.args;
  return { address: token, name, symbol, image: parseMetadata(metadataURI).image };
}
