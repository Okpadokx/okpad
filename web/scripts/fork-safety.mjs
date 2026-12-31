/** Refuse to sign unless the endpoint identifies itself as a local X Layer Anvil fork. */
export async function assertLocalFork(rpcUrl, fetchFn = fetch) {
  let url;
  try {
    url = new URL(rpcUrl);
  } catch {
    throw new Error("E2E RPC must be a local HTTP URL.");
  }
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username || url.password || url.search || url.hash || url.pathname !== "/"
  ) {
    throw new Error("E2E RPC must be a local HTTP URL.");
  }

  const response = await fetchFn(url.href, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_metadata", params: [] }),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Could not verify the local Anvil fork.");
  const body = await response.json();
  const metadata = body?.result;
  const is196 = (id) => {
    try {
      return (typeof id === "number" || typeof id === "string") && BigInt(id) === 196n;
    } catch {
      return false;
    }
  };
  if (
    body?.error || body?.id !== 1 ||
    typeof metadata?.clientVersion !== "string" || !/^anvil\//i.test(metadata.clientVersion) ||
    !is196(metadata.chainId) || !is196(metadata.forkedNetwork?.chainId)
  ) {
    throw new Error("E2E RPC must be an Anvil fork of X Layer mainnet (196).");
  }
}
