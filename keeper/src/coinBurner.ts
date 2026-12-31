/**
 * Buy back and burn. A coin whose creator fees go to its own burner (CoinBurnerFactory.usesBurner) spends them when
 * anyone calls CoinBurnerFactory.burn(coin). The call pays nothing back, so it is only made when enough fees wait.
 */
import { getAddress, type Address } from "viem";
import { coinBurnerFactoryAbi, erc20Abi, factoryAbi, feeRouterAbi } from "./abis.js";
import type { PlannedCall } from "./adapters.js";
import { encodeCall, readContract } from "./chain.js";
import { WOKB, type KeeperConfig } from "./config.js";
import { listLaunchTokens, mapLimit } from "./enumerate.js";
import type { RpcClient } from "./rpc.js";

/** The contract waits in all of these cases, and the fees stay in place for a later run. */
export const BURN_BENIGN_REVERTS = ["TooSoon", "NothingToBurn", "NoPriceHistory", "PriceTooHigh", "NothingBought"];

export async function burnCoinFees(p: {
  rpc: RpcClient;
  config: KeeperConfig;
  burners: Address;
  block: bigint;
  /** Fees worth a transaction, in units of the pair coin. */
  worthwhile: (quote: Address) => Promise<bigint>;
  runCall: (call: PlannedCall) => Promise<unknown>;
  log: (message: string) => void;
}): Promise<void> {
  const { rpc, config, burners, block, log } = p;
  const coins = await listLaunchTokens(rpc, config.addresses.factory, block);
  const used = await mapLimit(coins, 6, (coin) => readContract<boolean>(rpc, burners, coinBurnerFactoryAbi, "usesBurner", [coin], block));
  for (const coin of coins.filter((_, i) => used[i])) {
    try {
      const burner = getAddress(await readContract<Address>(rpc, burners, coinBurnerFactoryAbi, "burnerFor", [coin], block));
      const quote = getAddress(await readContract<Address>(rpc, config.addresses.factory, factoryAbi, "quoteOf", [coin], block));
      const native = quote.toLowerCase() === WOKB.toLowerCase();
      const [credit, held] = await Promise.all([
        native
          ? readContract<bigint>(rpc, config.addresses.feeRouter, feeRouterAbi, "creatorFees", [burner], block)
          : readContract<bigint>(rpc, config.addresses.feeRouter, feeRouterAbi, "creatorFeesQuote", [burner, quote], block),
        readContract<bigint>(rpc, quote, erc20Abi, "balanceOf", [burner], block),
      ]);
      const waiting = credit + held;
      if (waiting < (await p.worthwhile(quote))) continue;
      await p.runCall({
        kind: "collect",
        label: `burn ${coin} (${waiting})`,
        to: burners,
        data: encodeCall(coinBurnerFactoryAbi, "burn", [coin]),
        token: coin,
        benignReverts: BURN_BENIGN_REVERTS,
      });
    } catch (error) {
      log(`burn ${coin}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
