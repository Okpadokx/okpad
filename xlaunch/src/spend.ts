import { DAILY_SPEND_CAP_WEI, LAUNCH_COST_WEI } from "./config.js";
import { dayKey, type XLaunchStore } from "./store.js";

export function spendProblem(store: XLaunchStore, now = Date.now()): string | null {
  const today = dayKey(now);
  const spent = store.spendDay === today ? BigInt(store.spentWei || "0") : 0n;
  if (spent + LAUNCH_COST_WEI > DAILY_SPEND_CAP_WEI) return "The launcher wallet reached its daily spend cap.";
  return null;
}

export function noteSpend(store: XLaunchStore, now = Date.now()): void {
  const today = dayKey(now);
  const spent = store.spendDay === today ? BigInt(store.spentWei || "0") : 0n;
  store.spendDay = today;
  store.spentWei = (spent + LAUNCH_COST_WEI).toString();
}
