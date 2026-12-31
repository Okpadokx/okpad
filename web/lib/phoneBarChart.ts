/** True when the chart sits in the strip the phone bar would cover. */
export function chartCoveredByPhoneBar(
  chart: { top: number; bottom: number },
  viewportHeight: number,
  barHeight: number,
): boolean {
  if (barHeight <= 0 || viewportHeight <= 0) return false;
  const barTop = viewportHeight - barHeight;
  return chart.bottom > barTop && chart.top < viewportHeight;
}
