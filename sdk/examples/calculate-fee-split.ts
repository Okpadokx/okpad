import { calculateExtraTax, splitProtocolFee, wokbPresetRange } from "../dist/index.js";

const fee = 1_000_000_000_000_000_000n;
const split = splitProtocolFee(fee);
console.log("fee", split.total.toString());
console.log("creator70", split.creatorShare.toString());
console.log("treasury10", split.treasuryShare.toString());
console.log("buyback20", split.buybackShare.toString());
console.log(
  "conserved",
  split.creatorShare + split.treasuryShare + split.buybackShare === split.total,
);

const taxed = calculateExtraTax(fee, 300);
console.log("extraTax300bps", taxed.tax.toString());
console.log("netAfterTax", taxed.net.toString());

const range = wokbPresetRange(0, true);
console.log("preset32TokenIsToken0", {
  tickLower: range.tickLower,
  tickUpper: range.tickUpper,
  sqrtPriceX96: range.sqrtPriceX96.toString(),
});
