import assert from "node:assert/strict";
import test from "node:test";
import { bufferedContractGas, launchContractGas, launchGasLimit, LAUNCH_GAS_CAP, withGasBuffer } from "../gasBuffer.ts";

const request = { account: "0x1111111111111111111111111111111111111111", address: "0x2222222222222222222222222222222222222222", abi: [], functionName: "test" } as const;
const client = (estimateContractGas: () => Promise<bigint>) => ({ estimateContractGas }) as never;

test("gas buffers reject negative inputs and round upward", () => {
  assert.throws(() => withGasBuffer(-1n), RangeError);
  assert.throws(() => withGasBuffer(1n, -1n), RangeError);
  assert.throws(() => launchGasLimit(-1n), RangeError);
  assert.equal(withGasBuffer(0n), 0n);
  assert.equal(withGasBuffer(1n), 2n);
  assert.equal(withGasBuffer(10n ** 30n, 3000n), 13n * 10n ** 29n);
  assert.equal(launchGasLimit(LAUNCH_GAS_CAP), LAUNCH_GAS_CAP);
  assert.throws(() => launchGasLimit(LAUNCH_GAS_CAP + 1n));
});

test("gas estimation failures remain distinguishable from an excessive launch", async () => {
  const offline = client(async () => { throw new Error("RPC offline"); });
  assert.equal(await bufferedContractGas(offline, request), undefined);
  assert.equal(await launchContractGas(offline, request), undefined);
  const over = client(async () => { throw new Error(`gas required exceeds allowance (${LAUNCH_GAS_CAP})`); });
  await assert.rejects(launchContractGas(over, request), /more gas/);
  assert.equal(await bufferedContractGas(client(async () => 10n), request), 13n);
});
