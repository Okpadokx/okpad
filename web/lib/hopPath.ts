import { encodePacked, type Address } from "viem";
import { POOL_FEE } from "./config.ts";
import { quoteByAddress } from "./quotes.ts";

/** Uniswap route between OKB and a token paired with another coin. Built from constants only. */
export function hopPath(quote: Address, token: Address, buy: boolean): `0x${string}` | null {
  const asset = quoteByAddress(quote);
  const wokb = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as Address;
  if (token.toLowerCase() === quote.toLowerCase() || token.toLowerCase() === wokb.toLowerCase()) return null;
  if (!asset || asset.kind === "okb") return null;
  if (asset.kind === "usdc") {
    return buy
      ? encodePacked(["address", "uint24", "address", "uint24", "address"], [wokb, 500, quote, POOL_FEE, token])
      : encodePacked(["address", "uint24", "address", "uint24", "address"], [token, POOL_FEE, quote, 500, wokb]);
  }
  if (!asset.hop) return null;
  return buy
    ? encodePacked(
        ["address", "uint24", "address", "uint24", "address", "uint24", "address"],
        [wokb, asset.hop.feeIn, asset.hop.token, asset.hop.feeOut, quote, POOL_FEE, token],
      )
    : encodePacked(
        ["address", "uint24", "address", "uint24", "address", "uint24", "address"],
        [token, POOL_FEE, quote, asset.hop.feeOut, asset.hop.token, asset.hop.feeIn, wokb],
      );
}
