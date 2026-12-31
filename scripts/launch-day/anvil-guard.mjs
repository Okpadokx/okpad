import { createInterface } from "node:readline";

// A listening RPC alone could belong to a different process on the requested port.
const states = new WeakMap();

export function watchAnvil(child, port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Anvil port");
  const state = { port, bound: false, error: null };
  states.set(child, state);
  child.once("error", (error) => { state.error = error; });
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    const clean = line.replace(/\x1b\[[0-9;]*m/g, "").trim();
    if (clean === `Listening on 127.0.0.1:${port}`) state.bound = true;
  });
  return child;
}

function assertChildAlive(child, state) {
  if (!state) throw new Error("Anvil process is not tracked");
  if (state.error) throw new Error("Anvil failed to start: " + state.error.message);
  if (!child.pid || child.killed || child.exitCode !== null || child.signalCode !== null) {
    throw new Error("Anvil process is not running");
  }
}

export function assertAnvilRunning(child) {
  const state = states.get(child);
  assertChildAlive(child, state);
  if (!state.bound) throw new Error("Anvil has not bound the expected loopback port");
}

export async function waitForAnvil(child, url, readChainId, { tries = 80, delayMs = 250 } = {}) {
  const state = states.get(child);
  const endpoint = new URL(url);
  if (!state || endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || Number(endpoint.port) !== state.port) {
    throw new Error("Anvil RPC endpoint does not match the tracked process");
  }
  let lastError;
  for (let i = 0; i < tries; i++) {
    assertChildAlive(child, state);
    if (state.bound) {
      try {
        const chainId = await readChainId(url);
        assertAnvilRunning(child);
        if (chainId) return chainId;
      } catch (error) {
        lastError = error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw new Error("Tracked Anvil did not become ready" + (lastError ? ": " + lastError.message : ""));
}
