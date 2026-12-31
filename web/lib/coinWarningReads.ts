/**
 * Reads coin warning facts from chain. A call that reverts or returns nothing is left unset,
 * so a clean coin does not pick up a warning from a failed read.
 */

import { parseAbi, type Address, type PublicClient } from "viem";
import { launchpadAbi, lpLockerAbi } from "./abi.ts";
import { taxValueToBps, type CoinFacts } from "./coinWarnings.ts";
import { ALL_SUITES } from "./suites.ts";

const erc20 = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function creator() view returns (address)",
  "function owner() view returns (address)",
  "function buyTax() view returns (uint256)",
  "function sellTax() view returns (uint256)",
  "function taxBps() view returns (uint256)",
  "function extraTaxBps() view returns (uint256)",
  "function maxWallet() view returns (uint256)",
  "function maxWalletAmount() view returns (uint256)",
  "function maxTxAmount() view returns (uint256)",
  "function maxTransactionAmount() view returns (uint256)",
  "function locker() view returns (address)",
]);

const lockerAbi = parseAbi([
  "function unlockTime() view returns (uint256)",
  "function lockedUntil() view returns (uint256)",
]);

const nftAbi = parseAbi(["function ownerOf(uint256) view returns (address)"]);

async function read<T>(client: PublicClient, address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[] = []): Promise<T | undefined> {
  try {
    return (await client.readContract({ address, abi: abi as never, functionName, args: args as never })) as T;
  } catch {
    return undefined;
  }
}

async function okpadLaunch(client: PublicClient, factory: Address, token: Address): Promise<boolean> {
  try {
    const info = await client.readContract({
      address: factory,
      abi: launchpadAbi,
      functionName: "getTokenInfo",
      args: [token],
    });
    const recorded = (info as { token?: Address }).token;
    return Boolean(recorded && recorded.toLowerCase() === token.toLowerCase());
  } catch {
    return false;
  }
}

async function firstUint(client: PublicClient, address: Address, names: string[]): Promise<bigint | undefined> {
  for (const name of names) {
    const value = await read<bigint>(client, address, erc20, name);
    if (value !== undefined) return value;
  }
  return undefined;
}

export async function readCoinFacts(
  client: PublicClient,
  token: Address,
  options: { positionManager?: Address; nowSeconds?: number } = {},
): Promise<CoinFacts> {
  const [name, symbol, totalSupply] = await Promise.all([
    read<string>(client, token, erc20, "name"),
    read<string>(client, token, erc20, "symbol"),
    read<bigint>(client, token, erc20, "totalSupply"),
  ]);

  const facts: CoinFacts = {
    address: token,
    name,
    symbol,
    totalSupply,
    nowSeconds: options.nowSeconds,
  };

  const buyRaw = await firstUint(client, token, ["buyTax"]);
  const sellRaw = await firstUint(client, token, ["sellTax"]);
  const sharedRaw = buyRaw === undefined && sellRaw === undefined
    ? await firstUint(client, token, ["taxBps", "extraTaxBps"])
    : undefined;
  const buyBps = buyRaw !== undefined ? taxValueToBps(buyRaw) : sharedRaw !== undefined ? taxValueToBps(sharedRaw) : null;
  const sellBps = sellRaw !== undefined ? taxValueToBps(sellRaw) : sharedRaw !== undefined ? taxValueToBps(sharedRaw) : null;
  if (buyBps !== null && buyBps !== undefined) facts.buyTaxBps = buyBps;
  if (sellBps !== null && sellBps !== undefined) facts.sellTaxBps = sellBps;

  if (facts.buyTaxBps === undefined) {
    for (const suite of ALL_SUITES) {
      const launched = await okpadLaunch(client, suite.factory, token);
      if (!launched) continue;
      const tax = await read<number>(client, suite.factory, launchpadAbi, "extraTaxBpsOf", [token]);
      if (typeof tax === "number") {
        facts.buyTaxBps = tax;
        facts.sellTaxBps = tax;
      }
      break;
    }
  }

  const maxWallet = await firstUint(client, token, ["maxWallet", "maxWalletAmount"]);
  const maxTx = await firstUint(client, token, ["maxTxAmount", "maxTransactionAmount"]);
  if (maxWallet !== undefined) facts.maxWallet = maxWallet;
  if (maxTx !== undefined) facts.maxTx = maxTx;

  let creator = await read<Address>(client, token, erc20, "creator");
  if (!creator) {
    for (const suite of ALL_SUITES) {
      try {
        const info = await client.readContract({
          address: suite.factory,
          abi: launchpadAbi,
          functionName: "getTokenInfo",
          args: [token],
        });
        const found = (info as { creator?: Address; token?: Address }).creator;
        const recorded = (info as { token?: Address }).token;
        if (found && recorded && recorded.toLowerCase() === token.toLowerCase()) {
          creator = found;
          break;
        }
      } catch {
        // Not launched by this factory.
      }
    }
  }
  if (creator && totalSupply !== undefined) {
    const balance = await read<bigint>(client, token, erc20, "balanceOf", [creator]);
    if (balance !== undefined) facts.creatorBalance = balance;
  }

  const locker = await read<Address>(client, token, erc20, "locker");
  if (locker && locker !== "0x0000000000000000000000000000000000000000") {
    const unlock = (await read<bigint>(client, locker, lockerAbi, "unlockTime"))
      ?? (await read<bigint>(client, locker, lockerAbi, "lockedUntil"));
    if (unlock !== undefined) {
      facts.liquidityLocked = true;
      facts.liquidityUnlockAt = Number(unlock);
      const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
      if (Number(unlock) > 0 && Number(unlock) <= now) facts.liquidityLocked = false;
    }
  } else if (locker === "0x0000000000000000000000000000000000000000") {
    facts.liquidityLocked = false;
  } else {
    for (const suite of ALL_SUITES) {
      const positionId = await read<bigint>(client, suite.lpLocker, lpLockerAbi, "positionOf", [token]);
      if (positionId === undefined) continue;
      if (positionId === 0n) {
        // positionOf returns 0 for tokens this locker never held. Only treat that as unlocked
        // when the factory says this token was launched here.
        try {
          const info = await client.readContract({
            address: suite.factory,
            abi: launchpadAbi,
            functionName: "getTokenInfo",
            args: [token],
          });
          const recorded = (info as { token?: Address }).token;
          if (recorded && recorded.toLowerCase() === token.toLowerCase()) facts.liquidityLocked = false;
        } catch {
          // Unknown to this factory.
        }
        continue;
      }
      if (!options.positionManager) {
        facts.liquidityLocked = true;
        break;
      }
      const owner = await read<Address>(client, options.positionManager, nftAbi, "ownerOf", [positionId]);
      if (owner) facts.liquidityLocked = owner.toLowerCase() === suite.lpLocker.toLowerCase();
      else facts.liquidityLocked = true;
      break;
    }
  }

  return facts;
}
