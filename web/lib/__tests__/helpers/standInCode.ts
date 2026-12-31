/** Test chains run stand-in contracts. This pins their code, so the code check stays on in the tests. */
import { keccak256, type Address, type Hex } from "viem";
import { PINNED_CODE_HASHES } from "../../codeHashes.ts";
import { pinnedContracts } from "../../txGuard.ts";

export function pinStandInCode(codeAt: (address: Address) => Hex) {
  const pins = PINNED_CODE_HASHES as Record<string, Hex>;
  for (const key of Object.keys(pins)) delete pins[key];
  for (const { address } of pinnedContracts()) pins[address.toLowerCase()] = keccak256(codeAt(address));
}
