// Reads live OKPad FeeRouter state on X Layer Mainnet (196) and checks that the
// SDK's offline 70/10/20 split matches FeeRouter.previewSplit on-chain.
// Read-only: no private key, no transactions.
//
//   node 03-read-fee-router.mjs

import { formatUnits } from "viem";
import {
  BUYBACK_BPS,
  CREATOR_BPS,
  TREASURY_BPS,
  XLAYER_MAINNET_ADDRESSES,
  createOkpadPublicClient,
  directLaunchFactoryAbi,
  feeRouterAbi,
  getProtocolSnapshot,
  splitProtocolFee,
} from "@okpad/sdk";

const client = createOkpadPublicClient(process.env.XLAYER_RPC_URL || undefined);
const feeRouter = XLAYER_MAINNET_ADDRESSES.FeeRouter;

const chainId = await client.getChainId();
if (chainId !== XLAYER_MAINNET_ADDRESSES.chainId) {
  throw new Error(`Expected X Layer Mainnet chain id 196, got ${chainId}`);
}

const read = (functionName, args = []) =>
  client.readContract({ address: feeRouter, abi: feeRouterAbi, functionName, args });

const [
  snapshot,
  creatorBps,
  treasuryBps,
  buybackBps,
  platformTreasury,
  locker,
  wiringLocked,
  totalCreatorFeesAccrued,
  totalTreasuryFeesAccrued,
  totalOkbSpentOnBuybacks,
  totalMainTokenBurned,
] = await Promise.all([
  getProtocolSnapshot(client),
  read("CREATOR_BPS"),
  read("TREASURY_BPS"),
  read("BUYBACK_BPS"),
  read("platformTreasury"),
  read("locker"),
  read("wiringLocked"),
  read("totalCreatorFeesAccrued"),
  read("totalTreasuryFeesAccrued"),
  read("totalOkbSpentOnBuybacks"),
  read("totalMainTokenBurned"),
]);

const okb = (wei) => `${formatUnits(wei, 18)} OKB`;

console.log(`FeeRouter ${feeRouter} on X Layer Mainnet (chain ${chainId})`);
console.log(`  platformTreasury:          ${platformTreasury}`);
console.log(`  locker:                    ${locker}`);
console.log(`  wiringLocked:              ${wiringLocked}`);
console.log(`  mainToken:                 ${snapshot.mainToken}`);
console.log(`  mainTokenLocked:           ${snapshot.mainTokenLocked}`);
console.log(`  split (bps):               creator ${creatorBps} / treasury ${treasuryBps} / buyback ${buybackBps}`);
console.log(`  totalFeesCollected:        ${okb(snapshot.totalFeesCollected)}`);
console.log(`  totalCreatorFeesAccrued:   ${okb(totalCreatorFeesAccrued)}`);
console.log(`  totalTreasuryFeesAccrued:  ${okb(totalTreasuryFeesAccrued)}`);
console.log(`  treasuryFees (claimable):  ${okb(snapshot.treasuryFees)}`);
console.log(`  pendingBuybackOKB:         ${okb(snapshot.pendingBuybackOKB)}`);
console.log(`  totalOkbSpentOnBuybacks:   ${okb(totalOkbSpentOnBuybacks)}`);
console.log(`  totalMainTokenBurned:      ${formatUnits(totalMainTokenBurned, 18)} tokens`);

if (creatorBps !== CREATOR_BPS || treasuryBps !== TREASURY_BPS || buybackBps !== BUYBACK_BPS) {
  throw new Error("On-chain fee split bps differ from the SDK constants");
}
if (platformTreasury.toLowerCase() !== XLAYER_MAINNET_ADDRESSES.PLATFORM_TREASURY.toLowerCase()) {
  throw new Error("On-chain platformTreasury differs from the SDK address");
}

console.log("");
console.log("Fee split check: SDK splitProtocolFee vs on-chain previewSplit");
console.log("fee (OKB) | creator | treasury | buyback | matches");
const samples = [1n, 3n, 10n ** 15n, 10n ** 18n, 123_456_789_123_456_789n];
for (const fee of samples) {
  const sdkSplit = splitProtocolFee(fee);
  const [creatorShare, treasuryShare, buybackShare] = await read("previewSplit", [fee]);
  const matches =
    sdkSplit.creatorShare === creatorShare &&
    sdkSplit.treasuryShare === treasuryShare &&
    sdkSplit.buybackShare === buybackShare &&
    creatorShare + treasuryShare + buybackShare === fee;
  console.log(
    `${formatUnits(fee, 18)} | ${formatUnits(creatorShare, 18)} | ${formatUnits(treasuryShare, 18)} | ${formatUnits(buybackShare, 18)} | ${matches ? "yes" : "NO"}`,
  );
  if (!matches) throw new Error(`Split mismatch for fee ${fee}`);
}

// Claimable creator fees per launched token creator.
const factory = XLAYER_MAINNET_ADDRESSES.DirectLaunchFactory;
const tokenCount = await client.readContract({
  address: factory,
  abi: directLaunchFactoryAbi,
  functionName: "tokenCount",
});
const creators = new Set();
for (let i = 0n; i < tokenCount; i++) {
  const token = await client.readContract({
    address: factory,
    abi: directLaunchFactoryAbi,
    functionName: "tokenAt",
    args: [i],
  });
  creators.add(await client.readContract({
    address: factory,
    abi: directLaunchFactoryAbi,
    functionName: "feeRecipientOf",
    args: [token],
  }));
}

console.log("");
console.log("Claimable creator fees (OKB) by fee recipient");
for (const creator of creators) {
  const claimable = await read("creatorFees", [creator]);
  console.log(`  ${creator}: ${okb(claimable)}`);
}

console.log("\nFeeRouter reads complete. Nothing was signed or broadcast.");
