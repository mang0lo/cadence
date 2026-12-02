/**
 * Lift-served sports (alpine skiing, snowboarding) in the activities feature: the descent instead of the elevation
 * gain, and the runs-and-lifts card's numbers (apps/web/src/features/activities/lib/display.ts, lib/compare.ts).
 */
import { describe, expect, it } from 'vitest';
import type { ActivitySnow, WorkoutSummary } from '@cadence/shared';
import { createFormatter } from '@/lib/format';
import { createT, type Messages } from '@/lib/i18n';
import { namespaces } from '@/features/registry';
import { messages } from '@/features/activities/messages';
import { keyStats, shownElevation, snowRows, snowStats } from '@/features/activities/lib/display';
import { summaryRows } from '@/features/activities/lib/compare';

const en = createFormatter('metric', 'en-US', 'en');
const de = createFormatter('metric', 'de-DE', 'de');
const tEn = createT('en', 'en-US', namespaces);
const tDe = createT('de', 'de-DE', namespaces);

const day = {
  sport: 'alpine_ski',
  distanceM: 19_700,
  movingS: 2200,
  durationS: 4200,
  avgSpeed: 19_700 / 2200,
  avgHr: 128,
  energyKcal: 900,
  effort: 60,
  hasRoute: true,
  elevationGainM: 14,
  elevationLossM: 2190,
} as WorkoutSummary;

describe('the elevation a ski day shows', () => {
  it('is its descent, for runs and hikes still the gain', () => {
    expect(shownElevation(day)).toEqual({ descent: true, value: 2190 });
    expect(shownElevation({ ...day, sport: 'snowboard' })).toEqual({ descent: true, value: 2190 });
    expect(shownElevation({ ...day, sport: 'nordic_ski' })).toEqual({ descent: false, value: 14 });
    expect(shownElevation({ ...day, sport: 'hike', hasRoute: false, elevationGainM: 412 })).toEqual({ descent: false, value: 412 });
    // unknown, or zero without a route
    expect(shownElevation({ ...day, elevationLossM: null })).toBeNull();
    expect(shownElevation({ ...day, elevationLossM: undefined })).toBeNull();
    expect(shownElevation({ ...day, hasRoute: false, elevationLossM: 0 })).toBeNull();
    expect(shownElevation({ ...day, hasRoute: false, elevationLossM: 800 })).toEqual({ descent: true, value: 800 });
  });

  it('is a card stat labelled as descent', () => {
    const stat = keyStats(day, en, tEn).find((s) => s.key === 'elevation');
    expect(stat).toMatchObject({ label: 'Descent', value: '2,190', unit: 'm' });
    expect(keyStats(day, de, tDe).find((s) => s.key === 'elevation')).toMatchObject({ label: 'Tiefenmeter', value: '2.190' });
    expect(keyStats({ ...day, sport: 'hike' }, en, tEn).find((s) => s.key === 'elevation')).toMatchObject({
      label: 'Elevation gain',
      value: '14',
    });
  });

  it('is compared as descent', () => {
    const a = { ...day, elapsedS: 4300, maxHr: 170, avgPower: null, avgCadence: null };
    const b = { ...a, elevationLossM: 1800 };
    const keys = (rows: ReturnType<typeof summaryRows>) => rows.map((r) => r.key);
    expect(keys(summaryRows(a, b, null, true))).toContain('descent');
    expect(keys(summaryRows(a, b, null, true))).not.toContain('elevation');
    expect(summaryRows(a, b, null, true).find((r) => r.key === 'descent')).toMatchObject({ a: 2190, b: 1800, diff: 390 });
    expect(keys(summaryRows(a, b))).toContain('elevation');
  });
});

describe('the runs-and-lifts card', () => {
  const snow: ActivitySnow = {
    runs: [
      { startT: 400, endT: 900, descentM: 452, distanceM: 4000, movingS: 380, maxSpeed: 12.5 },
      { startT: 1300, endT: 2500, descentM: 402, distanceM: 3300, movingS: 350, maxSpeed: 11 },
    ],
    lifts: [
      { startT: 90, endT: 390, ascentM: 810 },
      { startT: 930, endT: 1170, ascentM: 384 },
    ],
    descentM: 880,
    liftAscentM: 1194,
    liftS: 540,
    movingS: 760,
    maxRunDescentM: 452,
    maxRunDistanceM: 4000,
  };

  it('lists runs and lifts in the order of the day, runs numbered', () => {
    expect(snowRows(snow).map((r) => (r.kind === 'run' ? `run ${r.n}` : 'lift'))).toEqual(['lift', 'run 1', 'lift', 'run 2']);
  });

  it('shows the key numbers in the user’s units and language', () => {
    const stats = snowStats(snow, de, tDe);
    expect(stats.map((s) => s.key)).toEqual([
      'runs',
      'descent',
      'lifts',
      'liftAscent',
      'liftTime',
      'moving',
      'biggestRun',
      'longestRun',
    ]);
    expect(stats.find((s) => s.key === 'liftAscent')).toMatchObject({ label: 'Mit dem Lift hinauf', value: '1.194', unit: 'm' });
    expect(stats.find((s) => s.key === 'longestRun')).toMatchObject({ label: 'Längste Abfahrt', unit: 'km' });
    const us = createFormatter('imperial', 'en-US', 'en');
    expect(snowStats(snow, us, tEn).find((s) => s.key === 'descent')).toMatchObject({ label: 'Descent', unit: 'ft' });
    expect(snowStats({ ...snow, runs: [], maxRunDescentM: null, maxRunDistanceM: null }, en, tEn).map((s) => s.key)).not.toContain(
      'biggestRun',
    );
  });

  it('has no lift numbers for a day without lift rides (a ski tour recorded as alpine skiing)', () => {
    const tour = { ...snow, lifts: [], liftAscentM: 0, liftS: 0 };
    expect(snowStats(tour, en, tEn).map((s) => s.key)).toEqual(['runs', 'descent', 'moving', 'biggestRun', 'longestRun']);
  });

  it('counts its runs in the right plural form', () => {
    expect(tEn('activities.snow.subtitle', { count: 1, descent: '452 m' })).toBe('1 run · 452 m down');
    expect(tDe('activities.snow.subtitle', { count: 12, descent: '4.520 m' })).toBe('12 Abfahrten · 4.520 m bergab');
    expect(tDe('activities.snow.run', { n: 3 })).toBe('Abfahrt 3');
  });

  it('says lift rides count toward neither the elevation gain, the moving time nor the distance', () => {
    expect(tEn('activities.snow.hint')).toBe('Lift rides count as neither climbing, moving time nor distance.');
    // German elevation gain is "Höhenmeter"; an "Anstieg" is one climb of the climbs card
    expect(tDe('activities.snow.hint')).toBe(
      'Liftfahrten zählen weder zu den Höhenmetern noch zur Bewegungszeit noch zur Distanz.',
    );
  });

  it('has every text in English and German with the same placeholders', () => {
    const leaves = (m: Messages, path = ''): [string, string][] =>
      Object.entries(m).flatMap(([k, v]) => (typeof v === 'string' ? [[`${path}${k}`, v] as [string, string]] : leaves(v, `${path}${k}.`)));
    const shape = (m: Messages) =>
      leaves(m)
        .filter(([path]) => /^(snow\.|stats\.descent$|compare\.summary\.descent$)/.test(path))
        .map(([path, text]) => `${path} ${[...new Set(text.match(/\{\w+\}/g) ?? [])].sort().join(' ')}`)
        .sort();
    expect(shape(messages.en).length).toBeGreaterThan(15);
    expect(shape(messages.de)).toEqual(shape(messages.en));
  });
});
