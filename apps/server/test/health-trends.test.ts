import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HealthTrend, HealthTrendsResponse } from '@cadence/shared';
import { run } from '../src/db/db';
import { addDays } from '../src/lib/time';
import { createHealthFixture, ts, type HealthFixture } from './health-fixture';

/**
 * Trends card: the last 90 days against the last 365 for the health measures (through the watch choice) and the
 * runs of the workouts table (hidden runs and duplicates left out).
 */
let fx: HealthFixture;
const D = '2026-06-30';
const RHR = 'HKQuantityTypeIdentifierRestingHeartRate';
const HRV = 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN';
const STEPS = 'HKQuantityTypeIdentifierStepCount';
/** Small deterministic noise in −1 … 1. */
const noise = (i: number) => (((i * 7) % 5) - 2) / 2;
let runSeq = 0;

function addRun(day: string, speed: number, hr: number, o: { hidden?: boolean; duplicateOf?: number } = {}) {
  const start = ts(`${day}T07:00:00+02:00`);
  const time = 2400;
  run(
    fx.db,
    `INSERT INTO workouts (athlete_id, ext_key, activity_type, sport, start_ts, end_ts, tz_min, duration_s, moving_s,
       distance_m, avg_hr, hidden, duplicate_of)
     VALUES (1, ?, 'HKWorkoutActivityTypeRunning', 'run', ?, ?, 120, ?, ?, ?, ?, ?, ?)`,
    [`run-${++runSeq}`, start, start + time, time, time, speed * time, hr, o.hidden ? 1 : 0, o.duplicateOf ?? null],
  );
}

function addNight(day: string, asleepMin: number) {
  const wake = ts(`${day}T06:30:00+02:00`);
  const bed = wake - asleepMin * 60 - 1200;
  run(
    fx.db,
    `INSERT INTO health_sleep_nights (athlete_id, day, kind, bed_ts, wake_ts, tz_bed_min, tz_wake_min, in_bed_s, asleep_s)
     VALUES (1, ?, 'night', ?, ?, 120, 120, ?, ?)`,
    [day, bed, wake, wake - bed, asleepMin * 60],
  );
}

const trend = (r: HealthTrendsResponse, key: string): HealthTrend => r.trends.find((t) => t.key === key)!;

beforeAll(async () => {
  fx = await createHealthFixture();
  fx.T.rhr = fx.addType(1, RHR, 'quantity', 'count/min', 'avg');
  fx.T.steps = fx.addType(2, STEPS, 'quantity', 'count', 'sum');
  for (let i = 0; i < 365; i++) {
    const day = addDays(D, -i);
    // resting HR 55 a year ago, 51 in the last 90 days; steps alternate around 8,000 all year
    fx.daily(RHR, day, (i < 90 ? 51 : 55) + noise(i));
    fx.daily(STEPS, day, i % 2 ? 7_000 : 9_000);
    // 7 h of sleep, 7.5 h in the last 90 nights
    addNight(day, (i < 90 ? 450 : 420) + 10 * noise(i));
  }
  // HRV only for the last 10 days: too little for a trend
  for (let i = 0; i < 10; i++) fx.daily(HRV, addDays(D, -i), 60);
  // a run every third day: 2.9 m/s at 150 bpm a year ago, 3.1 m/s in the last 90 days; faster runs at 170 bpm
  for (let i = 0; i < 365; i += 3) addRun(addDays(D, -i), (i < 90 ? 3.1 : 2.9) + noise(i) / 20, 150 + noise(i) * 2);
  for (let i = 1; i < 365; i += 30) addRun(addDays(D, -i), 3.6, 170);
  // neither a hidden run nor a duplicate counts
  addRun(addDays(D, -2), 6.5, 150, { hidden: true });
  addRun(addDays(D, -5), 6.5, 150, { duplicateOf: 1 });
  // the newest record: 07:00 on D, so D is not a complete day of steps yet
  fx.rec(fx.T.rhr!, `${D}T07:00:00+02:00`, `${D}T07:00:00+02:00`, { value: 51, tz: 120 });
  fx.refreshStats();
}, 60_000);

afterAll(async () => {
  await fx?.close();
});

describe('health trends: 90 against 365 days', () => {
  it('compares the windows, with the change in standard deviations', async () => {
    const r = await fx.getJson<HealthTrendsResponse>('/api/health/trends');
    expect(r).toMatchObject({ asOf: D, recentDays: 90, baselineDays: 365, minEffect: 0.5 });
    // measures without data (VO₂max, walking speed) are left out; the order is fixed
    expect(r.trends.map((t) => t.key)).toEqual(['restingHr', 'hrv', 'steps', 'sleep', 'runPace', 'runPaceAtHr']);
    const rhr = trend(r, 'restingHr');
    expect(rhr).toMatchObject({ metric: RHR, better: 'down', recentN: 90, baselineN: 365, direction: 'down', toDay: D });
    expect(rhr.recent!).toBeCloseTo(51, 0);
    expect(rhr.baseline!).toBeCloseTo((90 * 51 + 275 * 55) / 365, 0);
    expect(rhr.diff!).toBeCloseTo(rhr.recent! - rhr.baseline!, 9);
    expect(rhr.effect!).toBeCloseTo(rhr.diff! / rhr.sd!, 9);
    expect(rhr.effect!).toBeLessThan(-1);
    // one value per month of the 365 days (2025-07-01 … 2026-06-30), gap-free
    expect(rhr.months.map((m) => m.month)).toEqual(
      Array.from({ length: 12 }, (_, i) => {
        const d = new Date(Date.UTC(2025, 6 + i, 1));
        return d.toISOString().slice(0, 7);
      }),
    );
    expect(rhr.months.at(-1)!.value!).toBeCloseTo(51, 0);
    expect(trend(r, 'sleep')).toMatchObject({ metric: 'sleep', direction: 'up', recentN: 90 });
  });

  it('keeps the numbers but no direction without enough data', async () => {
    const r = await fx.getJson<HealthTrendsResponse>('/api/health/trends');
    expect(trend(r, 'hrv')).toMatchObject({ recent: 60, recentN: 10, baselineN: 10, effect: null, direction: null });
  });

  it('ends cumulative measures at the last complete day, and calls an unchanged one stable', async () => {
    const steps = trend(await fx.getJson<HealthTrendsResponse>('/api/health/trends'), 'steps');
    // the steps of the 364 days before D
    expect(steps).toMatchObject({ toDay: addDays(D, -1), recentN: 90, baselineN: 364, direction: 'stable' });
    expect(Math.abs(steps.effect!)).toBeLessThan(0.1);
  });

  it('compares the pace of visible runs, and at the same heart rate', async () => {
    const r = await fx.getJson<HealthTrendsResponse>('/api/health/trends');
    const pace = trend(r, 'runPace');
    // 122 easy runs + 13 fast ones; the hidden run and the duplicate are not among them
    expect(pace).toMatchObject({ metric: 'runs', better: 'up', baselineN: 135, direction: 'up' });
    const atHr = trend(r, 'runPaceAtHr');
    expect(atHr.hrBand).toEqual({ lo: 145, hi: 155 });
    expect(atHr).toMatchObject({ baselineN: 122, recentN: 30, direction: 'up' });
    // the fast runs at 170 bpm are outside the band: the easy runs alone
    expect(atHr.recent!).toBeCloseTo(3.1, 1);
    expect(atHr.baseline!).toBeCloseTo((30 * 3.1 + 92 * 2.9) / 122, 1);
  });

  it('follows the watch choice for resting HR', async () => {
    fx.addType(3, 'COROSRestingHeartRate', 'quantity', 'count/min', 'avg');
    for (let i = 0; i < 365; i++) fx.daily('COROSRestingHeartRate', addDays(D, -i), 48);
    run(fx.db, "INSERT OR REPLACE INTO settings (athlete_id, key, value) VALUES (1, 'core.settings', ?)", [
      JSON.stringify({ watch: 'coros' }),
    ]);
    const rhr = trend(await fx.getJson<HealthTrendsResponse>('/api/health/trends'), 'restingHr');
    expect(rhr).toMatchObject({ metric: 'COROSRestingHeartRate', recent: 48, baseline: 48, sd: 0, effect: null });
    run(fx.db, "DELETE FROM settings WHERE key = 'core.settings'");
    run(fx.db, "DELETE FROM daily_metrics WHERE metric = 'COROSRestingHeartRate'");
  });
});
