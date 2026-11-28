/**
 * The Body card on the activity page: which rows it shows, the tone of a value outside its normal range and the
 * wording of the interpretation codes (HEALTH_CONTEXT_NOTES).
 */
import { describe, expect, it } from 'vitest';
import {
  HEALTH_CONTEXT_NOTES,
  type HealthContext,
  type HealthContextMorning,
  type HealthContextValue,
  type SleepNight,
} from '@cadence/shared';
import { messages } from '@/features/health/messages';
import { CONTEXT_ROWS, contextRows, rangeTone } from '@/features/health/lib/context';
import { namespaces } from '@/features/registry';
import { createT, type Messages } from '@/lib/i18n';

const morning = (over: Partial<HealthContextMorning> = {}): HealthContextMorning => ({
  day: '2026-06-20',
  pending: false,
  readiness: null,
  night: null,
  hrv: null,
  restingHr: null,
  ...over,
});

const context = (over: Partial<HealthContext> = {}): HealthContext => ({
  workoutId: 1,
  before: morning(),
  after: morning({ day: '2026-06-21' }),
  recovery: null,
  sleepGoalS: 8 * 3600,
  notes: [],
  available: true,
  ...over,
});

const value = (status: HealthContextValue['status']): HealthContextValue => ({
  metric: 'HKQuantityTypeIdentifierRestingHeartRate',
  day: '2026-06-21',
  value: 55,
  range: null,
  z: null,
  status,
});

describe('Body card rows', () => {
  it('show the rows with a value before or after the activity, in their order', () => {
    expect(contextRows(context())).toEqual([]);
    const night = { asleepS: 25_000 } as SleepNight;
    const c = context({
      before: morning({ night, restingHr: value('within') }),
      after: morning({ readiness: { score: 40, band: 'normal', reasons: [] } }),
    });
    expect(contextRows(c)).toEqual(['readiness', 'night', 'restingHr']);
  });

  it('show the heart rate recovery only when it was measured', () => {
    const c = context({ recovery: { value: 30, ts: 0, usual: null, usualCount: 0 } });
    expect(contextRows(c)).toEqual(['recovery']);
    expect(CONTEXT_ROWS.at(-1)).toBe('recovery');
  });
});

describe('the tone of a value outside its normal range', () => {
  it('marks low HRV and high resting heart rate as strain, the other way round as good recovery', () => {
    expect(rangeTone('hrv', 'low')).toBe('critical');
    expect(rangeTone('hrv', 'high')).toBe('good');
    expect(rangeTone('restingHr', 'high')).toBe('critical');
    expect(rangeTone('restingHr', 'low')).toBe('good');
    for (const status of ['within', null] as const) {
      expect(rangeTone('hrv', status)).toBeNull();
      expect(rangeTone('restingHr', status)).toBeNull();
    }
  });
});

describe('Body card messages', () => {
  const at = (m: Messages, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o as Messages | undefined)?.[k], m);

  it('word every interpretation code and row in English and German', () => {
    for (const lang of ['en', 'de'] as const) {
      for (const code of HEALTH_CONTEXT_NOTES) expect(typeof at(messages[lang], `readiness.activity.notes.${code}`), `${lang} ${code}`).toBe('string');
      for (const row of CONTEXT_ROWS) expect(typeof at(messages[lang], `readiness.activity.rows.${row}`), `${lang} ${row}`).toBe('string');
    }
  });

  it('read as one line', () => {
    const en = createT('en', 'en-US', namespaces);
    const de = createT('de', 'de-DE', namespaces);
    const line = (t: typeof en, notes: string[]) => notes.map((n) => t(`health.readiness.activity.notes.${n}`)).join(' · ');
    expect(line(en, ['before.easy', 'after.hrvBaseline'])).toBe('Started on an easy-day readiness · HRV back to baseline the next morning');
    expect(line(de, ['before.ready', 'after.strained'])).toBe(
      'Gut erholt gestartet · Am nächsten Morgen HRV niedriger und Ruhepuls höher als üblich',
    );
    expect(en('health.readiness.activity.range.low', { range: '44–54 ms' })).toBe('below 44–54 ms');
    expect(de('health.readiness.activity.range.high', { range: '50–54 bpm' })).toBe('über 50–54 bpm');
  });
});
