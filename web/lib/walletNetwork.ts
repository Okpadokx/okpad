export type WalletNetworkState = "disconnected" | "unknown" | "wrong" | "ready";

export function walletNetworkState(connected: boolean, actual: number | null, expected: number): WalletNetworkState {
  if (!connected) return "disconnected";
  if (actual === null) return "unknown";
  return actual === expected ? "ready" : "wrong";
}
