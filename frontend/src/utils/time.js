const IST_OFFSET_MS = 330 * 60 * 1000;
const FEED_START_MS = Date.UTC(2026, 11, 7, 0, 0, 0);
const INTERVAL_MS = 5 * 60 * 1000;

export function formatUtcOrIst(tsUtc, tz = 'UTC', { compact = false } = {}) {
  if (!tsUtc) return '—';
  const baseMs = Date.parse(tsUtc);
  if (!Number.isFinite(baseMs)) return tsUtc;

  const shifted = tz === 'IST' ? baseMs + IST_OFFSET_MS : baseMs;
  const d = new Date(shifted);
  const pad = (n) => String(n).padStart(2, '0');
  const mm = pad(d.getUTCMonth() + 1);
  const dd = pad(d.getUTCDate());
  const hh = pad(d.getUTCHours());
  const min = pad(d.getUTCMinutes());

  if (compact) {
    return `${mm}-${dd} ${hh}:${min}`;
  }
  return `${d.getUTCFullYear()}-${mm}-${dd} ${hh}:${min} ${tz}`;
}

export function formatSlotLabel(slot, tz = 'UTC', compact = true) {
  const ms = FEED_START_MS + slot * INTERVAL_MS;
  return formatUtcOrIst(new Date(ms).toISOString(), tz, { compact });
}
