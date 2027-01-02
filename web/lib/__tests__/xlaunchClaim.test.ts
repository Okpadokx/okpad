import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("../../scripts/ts-ext-loader.mjs", import.meta.url);

const { xlaunchClaimMessage } = await import("../xlaunchClaim.ts");
const { checkMessage } = await import("../txGuard.ts");

test("an X launch claim message is one the wallet guard accepts", () => {
  const wallet = "0x1111111111111111111111111111111111111111";
  const issuedAt = Date.now();
  const message = xlaunchClaimMessage("42", wallet, issuedAt);
  assert.match(message, /^OKPad X launch claim\nDomain: okpad\.family\n/);
  checkMessage(message, issuedAt);
});
