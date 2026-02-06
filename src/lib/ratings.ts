export function normalizeRating(value?: number | null): number | null {
  if (value === undefined || value === null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;

  // Some endpoints return ratings scaled (e.g. 9200 -> 9.2)
  if (n > 100) return Math.round((n / 1000) * 10) / 10;
  return Math.round(n * 10) / 10;
}
