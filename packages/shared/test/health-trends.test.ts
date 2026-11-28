import { describe, expect, it } from 'vitest';
import {
  blockMeans,
  decodeHealthHighlight,
  encodeHealthHighlight,
  extremeRollingMean,
  longestStreak,
  shiftDay,
  type DayValue,
  type HealthHighlight,
} from '@cadence/shared';

const series = (start: string, values: (number | null)[]): DayValue[] =>
  values.flatMap((v, i) => (v === null ? [] : [{ day: shiftDay(start, i), value: v }]));

describe('health trend helpers', () => {
  it('finds the lowest and highest trailing mean and the first window that reaches it', () => {
    const pts = series('2026-01-01', [60, 58, 56, 54, 52, 50, 48, 50, 52, 54, 56, 58, 60, 48, 48]);
    const low = extremeRollingMean(pts, 3, 3, 'min')!;
    expect(low.value).toBeCloseTo(148 / 3, 9);
    expect(low).toMatchObject({ fromDay: '2026-01-06', day: '2026-01-08' });
    expect(extremeRollingMean(pts, 3, 3, 'max')).toEqual({ value: 58, fromDay: '2026-01-01', day: '2026-01-03' });
    // windows with too few values do not count
    expect(extremeRollingMean(series('2026-01-01', [40, null, null, 70, 71, 72]), 3, 3, 'min')!.value).toBe(71);
    expect(extremeRollingMean([], 7, 4, 'min')).toBeNull();
  });

  it('measures the longest run of consecutive days; a missing day breaks it, ties keep the first', () => {
    const pts = series('2026-03-01', [12_000, 11_000, 3_000, 10_500, 10_200, 10_100, null, 15_000, 16_000, 17_000]);
    expect(longestStreak(pts, (v) => v >= 10_000)).toEqual({ value: 3, fromDay: '2026-03-04', day: '2026-03-06' });
    expect(longestStreak(pts, (v) => v >= 20_000)).toBeNull();
    // across a month and a year boundary
    expect(longestStreak(series('2025-12-30', [1, 1, 1, 1]), () => true)).toEqual({ value: 4, fromDay: '2025-12-30', day: '2026-01-02' });
  });

  it('averages blocks of days back from the end, newest first', () => {
    const pts = series('2026-02-01', Array.from({ length: 21 }, (_, i) => (i < 7 ? 50 : i < 14 ? 55 : 60)));
    const b = blockMeans(pts, '2026-02-21', 7, 4, 4);
    expect(b.map((x) => x.mean)).toEqual([60, 55, 50, null]);
    expect(b[0]).toMatchObject({ fromDay: '2026-02-15', toDay: '2026-02-21', n: 7 });
    expect(b[3]).toMatchObject({ fromDay: '2026-01-25', toDay: '2026-01-31', n: 0 });
  });
});

describe('health highlights in an import summary', () => {
  it('survive the flat data of an import highlight', () => {
    const h: HealthHighlight = {
      id: 'deviation:restingHr',
      kind: 'deviation',
      message: 'deviationBelow',
      key: 'restingHr',
      metric: 'HKQuantityTypeIdentifierRestingHeartRate',
      tone: 'good',
      score: 3.2,
      day: '2026-06-30',
      values: { diff: -4.2, usual: 55, weeks: 3, fromDay: '2026-06-10', hrLo: null },
    };
    const data = encodeHealthHighlight(h);
    expect(data['v.weeks']).toBe(3);
    expect(decodeHealthHighlight(data)).toEqual(h);
    expect(decodeHealthHighlight({ ...data, kind: 'unknown' })).toBeNull();
    expect(decodeHealthHighlight({ key: 'x' })).toBeNull();
  });
});
