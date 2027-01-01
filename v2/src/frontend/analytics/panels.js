const byteUnits = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
const countUnits = ["", "k", "M", "B", "T"];
const numbers = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const regions = new Intl.DisplayNames("zh-CN", { type: "region", fallback: "none" });

export function formatNumber(value) {
  if (value == null) return "—";
  let magnitude = 0;
  let scaled = value;
  // 按 1000 进位自动切换 k / M / B / T；四舍五入后满 1000（如 999,999 → 1000.00 k）继续升级
  while (Math.abs(Number(scaled.toFixed(2))) >= 1_000 && magnitude < countUnits.length - 1) {
    scaled /= 1_000;
    magnitude += 1;
  }
  if (magnitude === 0) return formatExactNumber(value);
  return scaled.toFixed(2) + " " + countUnits[magnitude];
}

export function formatExactNumber(value) {
  return value == null ? "—" : numbers.format(value);
}

export function formatMetric(value, unit) {
  if (value == null) return "—";
  if (!unit) return formatNumber(value);
  if (unit !== "bytes") return numbers.format(value) + unit;

  let magnitude = 0;
  while (value >= 1024 && magnitude < byteUnits.length - 1) {
    value /= 1024;
    magnitude += 1;
  }
  return numbers.format(value) + " " + byteUnits[magnitude];
}

export function countryName(value) {
  return /^[A-Z]{2}$/.test(value) ? regions.of(value) ?? value : value;
}
