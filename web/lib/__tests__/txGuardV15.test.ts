/** The guard on the contracts that are live today. */
import { register } from "node:module";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);
// The site's own code picks /api/rpc and the version check only in a browser.
(globalThis as { window?: unknown }).window = { location: { origin: "https://okpad.family" } };
const { runGuardMatrix } = await import("./helpers/guardMatrix.ts");
await runGuardMatrix("V1.5", (suites) => suites.CURRENT_SUITE, 1);
