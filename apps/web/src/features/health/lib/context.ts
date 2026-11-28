/**
 * The Body card on the activity page (components/activity/BodyCard.tsx): which rows it shows, the tone of a morning
 * value outside its normal range and how value and range are rounded. Pure helpers (tests:
 * test/features/health/context.test.ts); the context itself is the server's (features/health/context.ts).
 */
import type { HealthContext, HealthContextValue } from '@cadence/shared';

/**
 * Rows of the card in display order: the readiness of each morning, the night that ended it, its HRV and resting
 * heart rate, and the heart rate recovery right after the activity.
 */
export const CONTEXT_ROWS = ['readiness', 'night', 'hrv', 'restingHr', 'recovery'] as const;
export type ContextRow = (typeof CONTEXT_ROWS)[number];

/** The rows with a value before or after the activity. */
export function contextRows(c: HealthContext): ContextRow[] {
  return CONTEXT_ROWS.filter((row) =>
    row === 'recovery' ? c.recovery !== null : c.before[row] !== null || c.after[row] !== null,
  );
}

/**
 * Tone of a value outside its normal range: HRV below and resting heart rate above it are signs of strain
 * ('critical'), the other way round of good recovery ('good'); within the range or without one: none.
 */
export function rangeTone(key: 'hrv' | 'restingHr', status: HealthContextValue['status']): 'good' | 'critical' | null {
  if (status !== 'low' && status !== 'high') return null;
  return status === (key === 'hrv' ? 'low' : 'high') ? 'critical' : 'good';
}

/** `v` rounded to `digits` decimals: to the nearest, up or down (a hair of float error tolerated). */
function roundAt(v: number, digits: number, mode: 'nearest' | 'up' | 'down' = 'nearest'): number {
  const x = v * 10 ** digits;
  const r = mode === 'up' ? Math.ceil(x - 1e-6) : mode === 'down' ? Math.floor(x + 1e-6) : Math.round(x);
  return r / 10 ** digits;
}

/**
 * A value and its normal range as the card writes them, in display units with `digits` decimals: the range rounded
 * like the value, except that the bound a value outside the range crossed is rounded inwards (low up, high down), so
 * the value never seems to sit on that edge ("51 bpm · below 52–54 bpm" for 51 against 51.2–54.3, not "below 51–54").
 * Where even that leaves them equal (51.6 against 51.7), all three get one more decimal.
 */
export function shownRange(
  value: number,
  range: { low: number; high: number },
  status: HealthContextValue['status'],
  digits: number,
): { digits: number; value: number; low: number; high: number } {
  const at = (d: number) => ({
    digits: d,
    value: roundAt(value, d),
    low: roundAt(range.low, d, status === 'low' ? 'up' : 'nearest'),
    high: roundAt(range.high, d, status === 'high' ? 'down' : 'nearest'),
  });
  const shown = at(digits);
  const onEdge = status === 'low' ? shown.value >= shown.low : status === 'high' && shown.value <= shown.high;
  return onEdge ? at(digits + 1) : shown;
}
