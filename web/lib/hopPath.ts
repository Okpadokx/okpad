import { encodePacked, type Address } from "viem";
import { POOL_FEE } from "./config.ts";
import { quoteByAddress } from "./quotes.ts";

/** Uniswap route between OKB and a token paired with another coin. Built from constants only. */
export function hopPath(quote: Address, token: Address, buy: boolean): `0x${string}` | null {
  const asset = quoteByAddress(quote);
  const wokb = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;
  if (token.toLowerCase() === quote.toLowerCase() || token.toLowerCase() === wokb.toLowerCase()) return null;
  if (!asset?.hop || asset.kind === "okb") return null;
  const { token: via, feeIn, feeOut } = asset.hop;
  // One pool between OKB and the pair coin, or two with a stablecoin in the middle.
  if (via.toLowerCase() === asset.address.toLowerCase()) {
    return buy
      ? encodePacked(["address", "uint24", "address", "uint24", "address"], [wokb, feeIn, quote, POOL_FEE, token])
      : encodePacked(["address", "uint24", "address", "uint24", "address"], [token, POOL_FEE, quote, feeIn, wokb]);
  }
  const types = ["address", "uint24", "address", "uint24", "address", "uint24", "address"] as const;
  return buy
    ? encodePacked(types, [wokb, feeIn, via, feeOut, quote, POOL_FEE, token])
    : encodePacked(types, [token, POOL_FEE, quote, feeOut, via, feeIn, wokb]);
}
