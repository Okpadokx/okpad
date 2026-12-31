/** The guard after a move to new contracts: new tokens and V1.5 tokens must both keep working. */
import { register } from "node:module";

const at = (n: number) => `0x16000000000000000000000000000000000000${n.toString(16).padStart(2, "0")}`;
process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS = at(1);
process.env.NEXT_PUBLIC_FEE_ROUTER_ADDRESS = at(2);
process.env.NEXT_PUBLIC_LP_LOCKER_ADDRESS = at(3);
process.env.NEXT_PUBLIC_TAX_ROUTER_ADDRESS = at(4);
process.env.NEXT_PUBLIC_HOLDER_DIVIDEND_FACTORY_ADDRESS = at(5);
process.env.NEXT_PUBLIC_DEPLOY_BLOCK = "85000000";
register("../../scripts/ts-ext-loader.mjs", import.meta.url);
(globalThis as { window?: unknown }).window = { location: { origin: "https://okpad.family" } };
const { runGuardMatrix } = await import("./helpers/guardMatrix.ts");
await runGuardMatrix("New contracts", (suites) => suites.CURRENT_SUITE, 2);
await runGuardMatrix("V1.5 tokens after the move", (suites) => suites.V1_5_SUITE, 3);
