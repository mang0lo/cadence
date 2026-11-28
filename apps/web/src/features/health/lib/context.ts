/**
 * The Body card on the activity page (components/activity/BodyCard.tsx): which rows it shows and the tone of a
 * morning value outside its normal range. Pure helpers (tests: test/features/health/context.test.ts); the context
 * itself is the server's (features/health/context.ts).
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
