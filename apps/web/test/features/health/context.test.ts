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
import { CONTEXT_ROWS, contextRows, rangeTone, shownRange } from '@/features/health/lib/context';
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
      after: morning({ readiness: { score: 40, band: 'normal' } }),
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

describe('a value and its normal range as the card writes them', () => {
  const range = (low: number, high: number) => ({ low, high });

  it('rounds the range like the value', () => {
    expect(shownRange(53, range(51.2, 54.3), 'within', 0)).toEqual({ digits: 0, value: 53, low: 51, high: 54 });
    expect(shownRange(57.4, range(52.1, 62.6), 'within', 0)).toEqual({ digits: 0, value: 57, low: 52, high: 63 });
    // also outside the range, where the value is clear of the bound it crossed: 52.2–61.9 reads 52–62 in both columns
    expect(shownRange(69, range(52.2, 61.9), 'high', 0)).toEqual({ digits: 0, value: 69, low: 52, high: 62 });
    expect(shownRange(49, range(51.6, 54.4), 'low', 0)).toEqual({ digits: 0, value: 49, low: 52, high: 54 });
    expect(shownRange(50, range(51.3, 54.4), 'low', 0)).toEqual({ digits: 0, value: 50, low: 51, high: 54 });
  });

  it('rounds the bound a value outside the range crossed inwards, so the value never sits on that edge', () => {
    // resting heart rate 51 against 51.2–54.3: "51 bpm · below 52–54 bpm", not "below 51–54"
    expect(shownRange(51, range(51.2, 54.3), 'low', 0)).toEqual({ digits: 0, value: 51, low: 52, high: 54 });
    expect(shownRange(55, range(51.2, 54.6), 'high', 0)).toEqual({ digits: 0, value: 55, low: 51, high: 54 });
    expect(shownRange(64, range(52.3, 62.1), 'high', 0)).toEqual({ digits: 0, value: 64, low: 52, high: 62 });
    // bounds already at the shown precision stay as they are
    expect(shownRange(50, range(52, 62), 'low', 0)).toEqual({ digits: 0, value: 50, low: 52, high: 62 });
    expect(shownRange(28.5, range(29, 31.3), 'low', 1)).toEqual({ digits: 1, value: 28.5, low: 29, high: 31.3 });
  });

  it('adds a decimal where rounding inwards is not enough', () => {
    expect(shownRange(51.6, range(51.7, 62.3), 'low', 0)).toEqual({ digits: 1, value: 51.6, low: 51.7, high: 62.3 });
    expect(shownRange(62.4, range(52, 62.3), 'high', 0)).toEqual({ digits: 1, value: 62.4, low: 52, high: 62.3 });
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
    // the baseline notes also stand for a value better than its range (HRV above, resting heart rate below it), which
    // the row shows as "above …" / "below …": they never claim the value is inside the range
    expect(line(en, ['before.easy', 'after.hrvBaseline'])).toBe(
      'Started on an easy-day readiness · HRV back to baseline or better the next morning',
    );
    expect(line(de, ['before.normal', 'after.baseline'])).toBe(
      'Mit üblicher Erholung gestartet · Am nächsten Morgen HRV und Ruhepuls wieder normal oder besser',
    );
    expect(line(de, ['before.ready', 'after.strained'])).toBe(
      'Gut erholt gestartet · Am nächsten Morgen HRV niedriger und Ruhepuls höher als üblich',
    );
    expect(en('health.readiness.activity.range.low', { range: '44–54 ms' })).toBe('below 44–54 ms');
    expect(de('health.readiness.activity.range.high', { range: '50–54 bpm' })).toBe('über 50–54 bpm');
  });
});
