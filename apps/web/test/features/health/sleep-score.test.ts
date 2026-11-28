import { describe, expect, it } from 'vitest';
import type { SleepDebt, SleepNight, SleepScore } from '@cadence/shared';
import { bedtimeShift, debtBars, meanScore, scoreBand, scoreParts, scoreTrend } from '@/features/health/lib/sleepScore';

const score = (value: number, bedtime = true): SleepScore => ({
  score: value,
  band: scoreBand(value),
  duration: { points: 40, max: bedtime ? 50 : 71, asleepS: 25_200, goalS: 28_800 },
  bedtime: bedtime ? { points: 25, max: 30, bedtimeMin: -30, usualMin: -60, deviationMin: 30, nights: 14 } : null,
  bedtimeMissing: bedtime ? null : 'untimed',
  interruptions: { points: 15, max: bedtime ? 20 : 29, awakenings: bedtime ? 3 : null, awakeS: 900 },
});

const night = (day: string, value: number | null, kind: SleepNight['kind'] = 'night'): SleepNight =>
  ({ day, kind, score: value === null ? null : score(value) }) as SleepNight;

describe('sleep score helpers', () => {
  it('maps values to bands like the server', () => {
    expect([100, 85, 84, 70, 69, 50, 49, 0].map(scoreBand)).toEqual([
      'excellent',
      'excellent',
      'good',
      'good',
      'fair',
      'fair',
      'poor',
      'poor',
    ]);
  });

  it('lists the parts in display order, the bedtime only when it was judged', () => {
    expect(scoreParts(score(80)).map((p) => [p.key, p.points, p.max])).toEqual([
      ['duration', 40, 50],
      ['bedtime', 25, 30],
      ['interruptions', 15, 20],
    ]);
    expect(scoreParts(score(80, false)).map((p) => [p.key, p.max])).toEqual([
      ['duration', 71],
      ['interruptions', 29],
    ]);
  });

  it('measures the bedtime shift across midnight', () => {
    expect(bedtimeShift(-30, -60)).toBe(30);
    expect(bedtimeShift(-60, -30)).toBe(-30);
    expect(bedtimeShift(30, -30)).toBe(60);
    // 12:10 (−710) after 11:50 (710): 20 minutes later, not 23 h earlier
    expect(bedtimeShift(-710, 710)).toBe(20);
    expect(bedtimeShift(710, -710)).toBe(-20);
  });

  it('builds the score trend with a 7-night average from three nights on, skipping naps and unscored nights', () => {
    const nights = [
      night('2026-03-04', 90),
      night('2026-03-01', 60),
      night('2026-03-02', 70),
      night('2026-03-02', 99, 'nap'),
      night('2026-03-03', null),
      night('2026-03-09', 80),
    ];
    const trend = scoreTrend(nights);
    expect(trend.map((p) => [p.night.day, p.score, p.avg7])).toEqual([
      ['2026-03-01', 60, null],
      ['2026-03-02', 70, null],
      ['2026-03-04', 90, (60 + 70 + 90) / 3],
      // the 7 days up to the 9th reach back to the 3rd only
      ['2026-03-09', 80, null],
    ]);
    expect(meanScore(nights)).toBe(75);
    expect(meanScore([])).toBeNull();
  });

  it('splits the nights of the debt window into bars above and below the goal and a debt line below zero', () => {
    const debt: SleepDebt = {
      day: '2026-03-03',
      goalS: 28_800,
      debtS: 3600,
      tracked: 2,
      nights: [
        { day: '2026-03-01', asleepS: 25_200, balanceS: -3600, debtS: 3600 },
        { day: '2026-03-02', asleepS: null, balanceS: null, debtS: 3600 },
        { day: '2026-03-03', asleepS: 30_600, balanceS: 1800, debtS: 2700 },
      ],
    };
    expect(debtBars(debt).map((b) => [b.day, b.aboveH, b.belowH, b.debtLineH])).toEqual([
      ['2026-03-01', null, -1, -1],
      ['2026-03-02', null, null, -1],
      ['2026-03-03', 0.5, null, -0.75],
    ]);
  });
});
