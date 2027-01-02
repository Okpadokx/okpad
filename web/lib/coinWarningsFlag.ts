/** New coin warnings stay off until NEXT_PUBLIC_COIN_WARNINGS=on. */
export function coinWarningsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_COIN_WARNINGS === "on";
}
