export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

const ID_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

/**
 * Computes the UTC epoch millisecond timestamp corresponding to 00:00:00.000 WIB (UTC+7)
 * of the current calendar day in Asia/Jakarta (no DST).
 */
export function getStartOfTodayWibMs(nowMs = Date.now()): number {
  return Math.floor((nowMs + WIB_OFFSET_MS) / DAY_MS) * DAY_MS - WIB_OFFSET_MS;
}

/**
 * Returns the deterministic calendar date key (`YYYY-MM-DD`) in `Asia/Jakarta` (WIB, UTC+7)
 * regardless of the host machine's local timezone.
 */
export function getWibDayKey(nowMs = Date.now()): string {
  const wibDate = new Date(nowMs + WIB_OFFSET_MS);
  const year = wibDate.getUTCFullYear();
  const month = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(wibDate.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Converts a `YYYY-MM-DD` WIB calendar date key into its exact UTC epoch ms
 * for `00:00:00.000 WIB` (`Asia/Jakarta`, UTC+7).
 */
export function parseWibDayKeyToStartMs(dayKeyWib: string, fallbackNowMs = Date.now()): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKeyWib.trim());
  if (!match) {
    return getStartOfTodayWibMs(fallbackNowMs);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMidnightMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  if (!Number.isFinite(utcMidnightMs)) {
    return getStartOfTodayWibMs(fallbackNowMs);
  }
  return utcMidnightMs - WIB_OFFSET_MS;
}

/**
 * Checks whether a timestamp falls on the current WIB calendar day (`00:00:00.000` to `23:59:59.999 WIB`).
 */
export function isTodayWib(timestampMs: number, nowMs = Date.now()): boolean {
  const startOfDay = getStartOfTodayWibMs(nowMs);
  return timestampMs >= startOfDay && timestampMs < startOfDay + DAY_MS;
}

/**
 * Formats position holding duration per tech-spec.md section 4.6:
 * - `< 1h` -> `42m`
 * - `< 24h` -> `14j 25m`
 * - `>= 24h` -> `3h 8j`
 * - `null` -> `—`
 */
export function formatPositionDuration(openedAtMs: number | null, nowMs = Date.now()): string {
  if (openedAtMs === null || !Number.isFinite(openedAtMs)) {
    return '—';
  }
  const diffMs = Math.max(0, nowMs - openedAtMs);
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) {
    const minutes = totalMinutes % 60;
    return `${totalHours}j ${minutes}m`;
  }
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return `${days}h ${hours}j`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Formats an epoch timestamp as `HH:mm:ss WIB` deterministically regardless of host timezone.
 */
export function formatWibTime(timestampMs: number): string {
  const wibDate = new Date(timestampMs + WIB_OFFSET_MS);
  const hh = pad2(wibDate.getUTCHours());
  const mm = pad2(wibDate.getUTCMinutes());
  const ss = pad2(wibDate.getUTCSeconds());
  return `${hh}:${mm}:${ss} WIB`;
}

/**
 * Formats an epoch timestamp as `DD Mon HH:mm WIB` deterministically regardless of host timezone.
 */
export function formatWibDateTime(timestampMs: number): string {
  const wibDate = new Date(timestampMs + WIB_OFFSET_MS);
  const day = pad2(wibDate.getUTCDate());
  const month = ID_MONTHS_SHORT[wibDate.getUTCMonth()] ?? 'Jan';
  const hh = pad2(wibDate.getUTCHours());
  const mm = pad2(wibDate.getUTCMinutes());
  return `${day} ${month} ${hh}:${mm} WIB`;
}
