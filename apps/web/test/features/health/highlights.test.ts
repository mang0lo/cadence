import { describe, expect, it } from 'vitest';
import type { HealthBest, HealthHighlight } from '@cadence/shared';
import { messages } from '@/features/health/messages';
import {
  badgeKey,
  bestDetail,
  bestValue,
  directionKey,
  highlightText,
  highlightsSubtitle,
  trendChange,
  type HighlightFormat,
} from '@/features/health/lib/highlights';
import { createT, type Lang } from '@/lib/i18n';

/** Plain formatters: the wording, not the number formats, is under test. */
const format = (lang: Lang): HighlightFormat => ({
  t: createT(lang, lang === 'de' ? 'de-DE' : 'en-US', { health: messages }),
  value: (metric, v) => (metric === 'HKCategoryTypeIdentifierSleepAnalysis' ? `${Math.round(v)} min` : `${Math.round(v * 10) / 10} u`),
  diff: (_metric, d) => `${Math.round(d * 10) / 10} u`,
  pace: (mps) => `${Math.round(1000 / mps)} s/km`,
  paceDiff: (a, b) => `${Math.abs(Math.round(1000 / b - 1000 / a))} s/km`,
  distance: (m) => `${m / 1000} km`,
  duration: (s) => `${s / 60} min`,
  pct: (x) => `${Math.round(x * 100)} %`,
  day: (d) => d,
  range: (from, to) => `${from}…${to}`,
  weight: (kg) => `${Math.round(kg * 10) / 10} kg`,
  sport: (s) => s.toUpperCase(),
});

const h = (o: Partial<HealthHighlight>): HealthHighlight => ({
  id: 'x',
  kind: 'deviation',
  message: 'deviationBelow',
  key: 'restingHr',
  metric: 'HKQuantityTypeIdentifierRestingHeartRate',
  tone: 'good',
  score: 3,
  day: '2026-06-30',
  values: {},
  ...o,
});

describe('health highlight wording', () => {
  it('states a deviation with its size, the weeks and the usual value', () => {
    const dev = h({ values: { diff: -4.62, usual: 55.1, weeks: 3, fromDay: '2026-06-10' } });
    expect(highlightText(format('en'), dev)).toEqual({
      text: 'Resting heart rate 4.6 u below your usual for 3 weeks',
      detail: 'usual: 55.1 u',
    });
    expect(highlightText(format('de'), dev).text).toBe('Ruhepuls seit 3 Wochen 4.6 u unter deinem üblichen Wert');
    const sleep = h({ message: 'deviationAbove', key: 'sleep', metric: 'sleep', values: { diff: 40, usual: 420, weeks: 2 } });
    expect(highlightText(format('en'), sleep).text).toBe('Time asleep 40 u above your usual for 2 weeks');
    expect(highlightText(format('en'), sleep).detail).toBe('usual: 420 min');
  });

  it('words a faster pace as faster, with the heart-rate band', () => {
    const pace = h({
      kind: 'trend',
      message: 'trendUp',
      key: 'runPaceAtHr',
      metric: 'runs',
      values: { recent: 3.125, baseline: 2.941, diff: 0.184, hrLo: 145, hrHi: 155 },
    });
    expect(highlightText(format('en'), pace)).toEqual({
      text: 'Pace at the same heart rate: 20 s/km faster over the last 90 days than over the last 365',
      detail: 'Runs at 145–155 bpm',
    });
    expect(highlightText(format('de'), pace).text).toBe('Tempo bei gleichem Puls: in den letzten 90 Tagen 20 s/km schneller als in den letzten 365');
    const vo2 = h({ kind: 'trend', message: 'trendDown', key: 'vo2max', metric: 'HKQuantityTypeIdentifierVO2Max', values: { recent: 44, baseline: 46, diff: -2 } });
    expect(highlightText(format('en'), vo2)).toEqual({ text: 'VO₂max: 2 u lower over the last 90 days than over the last 365', detail: '44 u · usual: 46 u' });
  });

  it('says how much more or less of a sport, with a verb for the common ones', () => {
    const run = h({
      kind: 'volume',
      message: 'volumeMore',
      key: 'run',
      metric: 'activities',
      values: { sport: 'run', measure: 'distance', recent: 75_000, average: 50_000, pct: 0.5, days: 30 },
    });
    expect(highlightText(format('en'), run)).toEqual({
      text: 'You ran 50 % more in the last 30 days than your 3-month average',
      detail: '75 km against 50 km on average',
    });
    expect(highlightText(format('de'), run).text).toBe('Du bist in den letzten 30 Tagen 50 % mehr gelaufen als im Schnitt der 3 Monate davor');
    const yoga = h({
      kind: 'volume',
      message: 'volumeLess',
      key: 'yoga',
      metric: 'activities',
      values: { sport: 'yoga', measure: 'time', recent: 3600, average: 7200, pct: -0.5, days: 30 },
    });
    expect(highlightText(format('en'), yoga)).toEqual({
      text: 'YOGA: 50 % less time in the last 30 days than your 3-month average',
      detail: '60 min against 120 min on average',
    });
  });

  it('names a best, its value, when it was set and the best before', () => {
    const best = h({
      kind: 'best',
      message: 'best',
      key: 'restingHr7d',
      values: { value: 50.15, fromDay: '2026-06-24', previous: 50.55 },
    });
    expect(highlightText(format('en'), best)).toEqual({
      text: 'Lowest 7-day resting heart rate: 50.2 u',
      detail: 'Week to 2026-06-30 · before: 50.6 u',
    });
    const streak: HealthBest = { key: 'stepStreak', metric: 'steps', value: 12, fromDay: '2026-03-01', day: '2026-03-12', target: 10_000 };
    expect(bestValue(format('en'), streak)).toBe('12 days in a row');
    expect(bestValue(format('de'), streak)).toBe('12 Tage am Stück');
    // the range through fmt.dayRange (one year for both ends when they share it)
    expect(bestDetail(format('en'), streak)).toBe('2026-03-01…2026-03-12 · at least 10,000 steps a day');
    const sleep: HealthBest = { key: 'sleepStreak', metric: 'sleep', value: 4, fromDay: '2026-05-01', day: '2026-05-04', target: 480 };
    expect(bestDetail(format('de'), sleep)).toBe('2026-05-01…2026-05-04 · dein Schlafziel von 480 min erreicht');
    const weight: HealthBest = {
      key: 'weightMilestone',
      metric: 'HKQuantityTypeIdentifierBodyMass',
      value: -0.1,
      fromDay: '2026-04-02',
      day: '2026-04-02',
      startKg: 80,
      startDay: '2025-01-05',
      changeKg: -8.2,
    };
    expect(bestValue(format('en'), weight)).toBe('10 % below your start weight');
    expect(bestDetail(format('en'), weight)).toBe('2026-04-02 · −8.2 kg from 80 kg (2025-01-05)');
    // a weight milestone is no "best": losing or gaining is the athlete's goal
    const en = format('en').t;
    expect(en(badgeKey({ kind: 'best', key: 'weightMilestone' })!)).toBe('New milestone');
    expect(format('de').t(badgeKey({ kind: 'best', key: 'weightMilestone' })!)).toBe('Neuer Meilenstein');
    expect(en(badgeKey({ kind: 'best', key: 'vo2max' })!)).toBe('New best');
    expect(badgeKey({ kind: 'deviation', key: 'restingHr' })).toBeNull();
  });

  it('shows the change of a run trend as pace, where lower is better', () => {
    const paceSeconds = (mps: number) => 1000 / mps;
    expect(trendChange({ metric: 'runs', recent: 3.125, baseline: 2.941, better: 'up' }, paceSeconds)).toEqual({ value: -20, good: 'down' });
    expect(trendChange({ metric: 'x', recent: 51, baseline: 54, better: 'down' }, paceSeconds)).toEqual({ value: -3, good: 'down' });
    expect(trendChange({ metric: 'x', recent: null, baseline: 54, better: 'down' }, paceSeconds)).toBeNull();
  });

  it('names the day the widget findings end on when it is not today', () => {
    const day = (d: string) => `<${d}>`;
    expect(highlightsSubtitle(format('en').t, day, '2026-11-28', '2026-11-28')).toBe('What stands out in your data');
    // an export of five days ago: "in the last 30 days" ends there
    expect(highlightsSubtitle(format('en').t, day, '2026-11-23', '2026-11-28')).toBe('As of <2026-11-23>');
    expect(highlightsSubtitle(format('de').t, day, '2026-11-23', '2026-11-28')).toBe('Stand <2026-11-23>');
    expect(highlightsSubtitle(format('en').t, day, null, '2026-11-28')).toBe('What stands out in your data');
  });

  it('names the direction of a trend, faster or slower for runs', () => {
    const t = format('en').t;
    expect(t(directionKey({ metric: 'runs', direction: 'up' }))).toBe('Faster');
    expect(t(directionKey({ metric: 'runs', direction: 'down' }))).toBe('Slower');
    expect(t(directionKey({ metric: 'runs', direction: 'stable' }))).toBe('Stable');
    expect(t(directionKey({ metric: 'HKQuantityTypeIdentifierVO2Max', direction: 'up' }))).toBe('Rising');
    expect(format('de').t(directionKey({ metric: 'sleep', direction: null }))).toBe('Zu wenig Daten');
  });
});

describe('health trends messages', () => {
  it('have every plural with the same placeholders in en and de', () => {
    const plurals = ['highlights.messages.deviationBelow', 'highlights.messages.deviationAbove', 'bests.stepDays', 'bests.sleepNights'];
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort();
    for (const key of plurals)
      for (const lang of ['en', 'de'] as const) {
        const m = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], messages[lang]) as { one: string; other: string };
        expect(vars(m.one), `${lang}.${key}`).toEqual(vars(m.other));
      }
  });
});
