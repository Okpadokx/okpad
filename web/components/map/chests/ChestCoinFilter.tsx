"use client";

import { CoinPicker } from "@/components/map/CoinPicker";
import { usePicks } from "@/components/map/usePicks";
import { useWalletSession } from "@/components/WalletSession";
import type { ChestInfo } from "@/lib/chestOrder";

type Coin = ChestInfo["coin"];

export function ChestCoinFilter({ coins, onPick }: { coins: readonly Coin[]; onPick: (coin: Coin) => void }) {
  const { account } = useWalletSession();
  const picks = usePicks(true, account, coins);
  return (
    <CoinPicker
      list={picks}
      account={account}
      onPick={(address) => {
        const row = picks.rows.find((one) => one.address.toLowerCase() === address);
        if (row) onPick({ address, name: row.name, symbol: row.symbol, image: row.image });
      }}
    />
  );
}
