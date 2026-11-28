import { describe, expect, it } from 'vitest';
import { shiftDay, type DayValue, type HealthHighlight } from '@cadence/shared';
import { betterBest, computeBests, weightMilestone, type BestsInput } from '../src/features/health/bests';
import { deviationOf, rankHighlights, trendDirection, volumeChange } from '../src/features/health/highlights';

const END = '2026-06-30';
/** Values of the `n` days up to END, newest last; f(i) with i = days before END. */
const days = (n: number, f: (i: number) => number | null): DayValue[] =>
  Array.from({ length: n }, (_, k) => n - 1 - k).flatMap((i) => {
    const v = f(i);
    return v === null ? [] : [{ day: shiftDay(END, -i), value: v }];
  });
const noise = (i: number) => (((i * 7) % 5) - 2) / 2;
const series = (metric: string, points: DayValue[]) => ({ metric, end: END, points });

describe('highlight rules', () => {
  it('finds weeks in a row beyond one standard deviation of the usual', () => {
    const d = deviationOf(days(365, (i) => (i < 21 ? 50 : 55) + noise(i)), END)!;
    expect(d).toMatchObject({ direction: 'down', weeks: 3, fromDay: shiftDay(END, -20) });
    expect(d.diff).toBeCloseTo(50 - d.usual, 1);
    expect(d.usual).toBeCloseTo((21 * 50 + 344 * 55) / 365, 1);
    // one deviating week is no highlight; neither is a usual latest week after deviating ones
    expect(deviationOf(days(365, (i) => (i < 7 ? 50 : 55) + noise(i)), END)).toBeNull();
    expect(deviationOf(days(365, (i) => (i >= 7 && i < 28 ? 50 : 55) + noise(i)), END)).toBeNull();
    // weeks with fewer than 4 values stop the count
    expect(deviationOf(days(365, (i) => (i < 21 ? (i % 7 < 3 ? 50 : null) : 55 + noise(i))), END)).toBeNull();
    // too little data for a usual
    expect(deviationOf(days(40, (i) => (i < 21 ? 50 : 55)), END)).toBeNull();
  });

  it('turns a change into a direction from half a standard deviation', () => {
    expect([trendDirection(null), trendDirection(0.49), trendDirection(-0.5), trendDirection(1.2)]).toEqual([null, 'stable', 'down', 'up']);
  });

  it('compares 30 days of training with the average 30 days of the 90 before', () => {
    expect(volumeChange(75_000, 150_000)).toBeCloseTo(0.5, 9);
    expect(volumeChange(30_000, 150_000)).toBeCloseTo(-0.4, 9);
    expect(volumeChange(1, 0)).toBeNull();
  });

  it('ranks the strongest first, one per measure', () => {
    const h = (id: string, key: string, score: number) => ({ id, key, score }) as HealthHighlight;
    const out = rankHighlights([h('trend:hrv', 'hrv', 1.2), h('deviation:hrv', 'hrv', 2.4), h('volume:run', 'run', 3), h('best:vo2max', 'vo2max', 2)], 3);
    expect(out.map((x) => x.id)).toEqual(['volume:run', 'deviation:hrv', 'best:vo2max']);
  });
});

describe('health bests', () => {
  const input = (): BestsInput => ({
    // the lowest 7-day resting HR in March, an equally low week later does not take it over
    restingHr: series('rhr', days(400, (i) => (i >= 100 && i < 107 ? 47 : i >= 10 && i < 17 ? 47 : 52))),
    hrv: series('hrv', days(400, (i) => (i >= 200 && i < 207 ? 80 : 55))),
    vo2max: series('vo2', days(400, (i) => (i % 5 ? null : i === 50 ? 48.4 : 45))),
    // 12 days of 10,000 steps in a row, later 5
    steps: series('steps', days(400, (i) => (i >= 300 && i < 312 ? 12_000 : i < 5 ? 11_000 : 6_000))),
    sleep: series('sleep', days(400, (i) => (i >= 30 && i < 34 ? 500 : 420))),
    weight: null,
    sleepGoalMin: 480,
  });

  it('finds every best, the first window that reaches it', () => {
    const b = new Map(computeBests(input()).map((x) => [x.key, x]));
    expect([...b.keys()]).toEqual(['restingHr7d', 'hrv7d', 'vo2max', 'stepStreak', 'sleepStreak']);
    expect(b.get('restingHr7d')).toMatchObject({ value: 47, fromDay: shiftDay(END, -106), day: shiftDay(END, -100) });
    expect(b.get('hrv7d')).toMatchObject({ value: 80, day: shiftDay(END, -200) });
    expect(b.get('vo2max')).toMatchObject({ metric: 'vo2', value: 48.4, fromDay: shiftDay(END, -50), day: shiftDay(END, -50) });
    expect(b.get('stepStreak')).toMatchObject({ value: 12, target: 10_000, fromDay: shiftDay(END, -311), day: shiftDay(END, -300) });
    expect(b.get('sleepStreak')).toMatchObject({ value: 4, target: 480, day: shiftDay(END, -30) });
  });

  it('judges the data up to a day, for what an import added', () => {
    const before = new Map(computeBests(input(), shiftDay(END, -60)).map((x) => [x.key, x]));
    // the VO₂max of 48.4 came later
    expect(before.get('vo2max')!.value).toBe(45);
    expect(before.get('sleepStreak')).toBeUndefined();
    expect(betterBest('vo2max', 48.4, 45)).toBe(true);
    expect(betterBest('restingHr7d', 47, 47)).toBe(false);
    expect(betterBest('restingHr7d', 46.9, 47)).toBe(true);
    expect(betterBest('weightMilestone', -0.1, 0.05)).toBe(true);
  });

  it('marks weight milestones every 5 % from the first week, either way', () => {
    // 80 kg, 78, down to 75.6 (−5.5 %), then −10.6 % (71.5) from 120 days ago, back up to 74
    const w = days(300, (i) => (i > 280 ? 80 : i > 200 ? 78 : i > 120 ? 75.6 : i > 60 ? 71.5 : 74));
    const m = weightMilestone('kg', w)!;
    expect(m).toMatchObject({ key: 'weightMilestone', value: -0.1, startKg: 80, startDay: shiftDay(END, -299) });
    expect(m.changeKg!).toBeCloseTo(-8.5, 1);
    // the first day the 7-day mean was 10 % below: a full week at 71.5 kg
    expect(m).toMatchObject({ fromDay: shiftDay(END, -114), day: shiftDay(END, -114) });
    expect(weightMilestone('kg', days(100, () => 80))).toBeNull();
    expect(weightMilestone('kg', days(100, (i) => (i > 50 ? 60 : 69)))!.value).toBe(0.15);
  });
});
