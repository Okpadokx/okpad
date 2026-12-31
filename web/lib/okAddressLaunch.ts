/**
 * Picks the salt for a launch through the existing launchSalt field.
 * A user-entered custom salt always wins. Otherwise the miner fills launchSalt.
 * Right before send, predictToken is re-checked; a moved creatorNonce re-mines.
 * Mining failure falls back to a normal salt and never blocks the launch.
 */
import type { Address, Hex, PublicClient } from "viem";
import { OK_ADDRESS_ENABLED, LAUNCHPAD_ADDRESS } from "./config";
import {
  hasOkAddressEnding,
  predictTokenOffchain,
  predictTokenOnchain,
  readerFromClient,
} from "./okAddress";
import { mineOkAddressInWorker } from "./okAddressClient";
import { randomLaunchSalt } from "./okAddressMine";

export const OK_ADDRESS_FALLBACK_MESSAGE =
  "Could not find an OK address in time. This launch will use a normal address.";

export const OK_ADDRESS_CUSTOM_NOTE =
  "This custom address will not end in 0C0C.";

export type ResolveOkLaunchSaltOptions = {
  client: PublicClient;
  creator: Address;
  name: string;
  symbol: string;
  quote?: Address | string | null;
  /** Salt already held in launchSalt, mined or user-entered. */
  currentSalt?: Hex | "";
  /** True when the user picked a custom address. That salt is kept. */
  userPicked?: boolean;
  factory?: Address;
  mine?: typeof mineOkAddressInWorker;
  enabled?: boolean;
};

export type ResolveOkLaunchSaltResult = {
  salt: Hex;
  address: Address | null;
  mined: boolean;
  fallback: boolean;
  remined: boolean;
  userPicked: boolean;
  message: string;
};

async function mineOnce(options: ResolveOkLaunchSaltOptions): Promise<{ salt: Hex; address: Address } | null> {
  const factory = (options.factory ?? LAUNCHPAD_ADDRESS) as Address;
  const reader = readerFromClient(options.client, factory);
  const predicted = await predictTokenOffchain(reader, options.creator, options.name, options.symbol, randomLaunchSalt(), factory);
  const mine = options.mine ?? mineOkAddressInWorker;
  const mined = await mine({
    creator: options.creator,
    name: options.name,
    symbol: options.symbol,
    inputs: predicted.inputs,
    quote: options.quote,
  });
  if (!mined.found || !mined.salt || !mined.address) return null;
  return { salt: mined.salt, address: mined.address };
}

async function readPredicted(
  options: ResolveOkLaunchSaltOptions,
  salt: Hex,
): Promise<Address | null> {
  const factory = (options.factory ?? LAUNCHPAD_ADDRESS) as Address;
  try {
    return await predictTokenOnchain(options.client, options.creator, options.name, options.symbol, salt, factory);
  } catch {
    return null;
  }
}

export async function resolveOkLaunchSalt(options: ResolveOkLaunchSaltOptions): Promise<ResolveOkLaunchSaltResult> {
  const enabled = options.enabled ?? OK_ADDRESS_ENABLED;
  const currentSalt = options.currentSalt || "";
  const userPicked = Boolean(options.userPicked && currentSalt);

  if (userPicked) {
    const address = await readPredicted(options, currentSalt as Hex);
    const note = address && !hasOkAddressEnding(address) ? OK_ADDRESS_CUSTOM_NOTE : "";
    return {
      salt: currentSalt as Hex,
      address,
      mined: false,
      fallback: false,
      remined: false,
      userPicked: true,
      message: note,
    };
  }

  if (!enabled) {
    return {
      salt: (currentSalt || randomLaunchSalt()) as Hex,
      address: null,
      mined: false,
      fallback: false,
      remined: false,
      userPicked: false,
      message: "",
    };
  }

  let remined = false;
  try {
    if (currentSalt) {
      const address = await readPredicted(options, currentSalt as Hex);
      if (address && hasOkAddressEnding(address)) {
        return {
          salt: currentSalt as Hex,
          address,
          mined: true,
          fallback: false,
          remined: false,
          userPicked: false,
          message: "",
        };
      }
      remined = true;
    }

    const first = await mineOnce(options);
    if (first) {
      const address = await readPredicted(options, first.salt);
      if (address && hasOkAddressEnding(address) && address.toLowerCase() === first.address.toLowerCase()) {
        return {
          salt: first.salt,
          address,
          mined: true,
          fallback: false,
          remined,
          userPicked: false,
          message: "",
        };
      }
      remined = true;
      const second = await mineOnce(options);
      if (second) {
        const again = await readPredicted(options, second.salt);
        if (again && hasOkAddressEnding(again) && again.toLowerCase() === second.address.toLowerCase()) {
          return {
            salt: second.salt,
            address: again,
            mined: true,
            fallback: false,
            remined: true,
            userPicked: false,
            message: "",
          };
        }
      }
    }
  } catch {
    /* fall through to a normal salt */
  }

  return {
    salt: randomLaunchSalt(),
    address: null,
    mined: false,
    fallback: true,
    remined,
    userPicked: false,
    message: OK_ADDRESS_FALLBACK_MESSAGE,
  };
}
