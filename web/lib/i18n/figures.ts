/** Numbers, dates and times that the site writes the English way, written the Chinese way. */

const UNITS: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** $1.23M is $123万. Chinese counts in ten thousands (万) and hundred millions (亿). */
function amount(digits: string, unit: string): string {
  const n = Number(digits.replace(/,/g, "")) * UNITS[unit]!;
  if (n < 1e4) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  const [size, name] = n >= 1e12 ? [1e12, "万亿"] : n >= 1e8 ? [1e8, "亿"] : [1e4, "万"];
  return (n / size).toLocaleString("en-US", { maximumFractionDigits: n / size >= 1000 ? 0 : 2 }) + name;
}

function date(m: RegExpExecArray): string | null {
  const month = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1;
  if (!month) return null;
  const day = (m[3] ? m[3] + "年" : "") + month + "月" + Number(m[2]) + "日";
  if (!m[4]) return day;
  const hour = m[6] ? (Number(m[4]) % 12) + (m[6].toUpperCase() === "PM" ? 12 : 0) : Number(m[4]);
  return day + " " + String(hour).padStart(2, "0") + ":" + m[5] + (m[7] ? " " + m[7] : "");
}

/** The Chinese form of one figure, or null when the text is something else. */
export function chineseFigure(text: string): string | null {
  const money = /^([~<+-]*\$?)(\d[\d,]*(?:\.\d+)?)([KMBT])(\+?)$/.exec(text);
  if (money) return money[1]! + amount(money[2]!, money[3]!) + money[4]!;
  const when = /^([A-Z][a-z]{2,8}) (\d{1,2})(?:, (\d{4}))?(?:,? (?:at )?(\d{1,2}):(\d{2})(?:\s?([AP]M))?(?: (UTC|[A-Z]{2,4}))?)?$/.exec(text);
  return when ? date(when) : null;
}
