import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HealthBestsResponse, HealthHighlightsResponse, HealthTrendsResponse } from '@cadence/shared';
import { run } from '../src/db/db';
import { addDays } from '../src/lib/time';
import { createHealthFixture, type HealthFixture } from './health-fixture';

/** Highlights (significant findings as message keys + canonical values) and health bests through the API. */
let fx: HealthFixture;
const D = '2026-06-30';
const RHR = 'HKQuantityTypeIdentifierRestingHeartRate';
const STEPS = 'HKQuantityTypeIdentifierStepCount';
const noise = (i: number) => (((i * 7) % 5) - 2) / 2;

function activity(day: string, sport: string, distanceM: number, movingS: number) {
  run(
    fx.db,
    `INSERT INTO daily_activity (athlete_id, day, sport, count, duration_s, moving_s, distance_m, elevation_m, energy_kcal, effort)
     VALUES (1, ?, ?, 1, ?, ?, ?, 0, 0, 0)`,
    [day, sport, movingS, movingS, distanceM],
  );
}

beforeAll(async () => {
  fx = await createHealthFixture();
  fx.T.rhr = fx.addType(1, RHR, 'quantity', 'count/min', 'avg');
  fx.T.steps = fx.addType(2, STEPS, 'quantity', 'count', 'sum');
  for (let i = 0; i < 365; i++) {
    const day = addDays(D, -i);
    // the last three weeks 5 bpm below the usual 55, lowest at the end
    fx.daily(RHR, day, i < 21 ? 50 + i * 0.05 : 55 + noise(i));
    // 10,000 steps on 6 days in a row in the autumn
    fx.daily(STEPS, day, i >= 200 && i < 206 ? 12_000 : 6_000 + 100 * noise(i));
  }
  // runs: 5 km every third day in the 90 days before the last 30, every second day in the last 30 (+50 %)
  for (let i = 30; i < 120; i += 3) activity(addDays(D, -i), 'run', 5000, 1800);
  for (let i = 0; i < 30; i += 2) activity(addDays(D, -i), 'run', 5000, 1800);
  // rides: about as much as before (+12.5 %), no highlight
  for (let i = 30; i < 120; i += 11) activity(addDays(D, -i), 'ride', 20_000, 3600);
  for (let i = 0; i < 30; i += 10) activity(addDays(D, -i), 'ride', 20_000, 3600);
  fx.rec(fx.T.rhr!, `${D}T07:00:00+02:00`, `${D}T07:00:00+02:00`, { value: 50, tz: 120 });
  fx.refreshStats();
}, 60_000);

afterAll(async () => {
  await fx?.close();
});

describe('health highlights', () => {
  it('states the significant findings, strongest first', async () => {
    const r = await fx.getJson<HealthHighlightsResponse>('/api/health/highlights');
    expect(r.asOf).toBe(D);
    expect(r.highlights.map((h) => h.id)).toEqual(['deviation:restingHr', 'volume:run', 'best:restingHr7d']);
    const [dev, vol, best] = r.highlights;
    expect(dev).toMatchObject({ kind: 'deviation', message: 'deviationBelow', key: 'restingHr', metric: RHR, tone: 'good', day: D });
    expect(dev!.values).toMatchObject({ weeks: 3, fromDay: addDays(D, -20) });
    expect(Number(dev!.values.diff)).toBeCloseTo(50.5 - Number(dev!.values.usual), 0);
    expect(dev!.score).toBeGreaterThan(2);
    expect(vol).toMatchObject({ kind: 'volume', message: 'volumeMore', key: 'run', metric: 'activities', tone: 'neutral' });
    expect(vol!.values).toMatchObject({ sport: 'run', measure: 'distance', recent: 75_000, days: 30 });
    expect(Number(vol!.values.average)).toBeCloseTo(50_000, 6);
    expect(Number(vol!.values.pct)).toBeCloseTo(0.5, 6);
    expect(best).toMatchObject({ kind: 'best', message: 'best', key: 'restingHr7d', tone: 'good', day: D });
    expect(Number(best!.values.value)).toBeCloseTo(50.15, 6);
  });

  it('has nothing to say without data', async () => {
    const empty = await createHealthFixture();
    try {
      expect(await empty.getJson<HealthHighlightsResponse>('/api/health/highlights')).toEqual({ asOf: null, highlights: [] });
      expect(await empty.getJson<HealthBestsResponse>('/api/health/bests')).toEqual({ asOf: null, bests: [] });
      expect((await empty.getJson<HealthTrendsResponse>('/api/health/trends')).trends).toEqual([]);
    } finally {
      await empty.close();
    }
  });
});

describe('health bests', () => {
  it('lists the bests of the whole history in a fixed order', async () => {
    const r = await fx.getJson<HealthBestsResponse>('/api/health/bests');
    expect(r.asOf).toBe(D);
    expect(r.bests.map((b) => b.key)).toEqual(['restingHr7d', 'stepStreak']);
    expect(r.bests[0]).toMatchObject({ metric: RHR, fromDay: addDays(D, -6), day: D });
    expect(r.bests[0]!.value).toBeCloseTo(50.15, 6);
    // steps end at the last complete day; the streak is long past
    expect(r.bests[1]).toMatchObject({ metric: STEPS, value: 6, target: 10_000, fromDay: addDays(D, -205), day: addDays(D, -200) });
  });
});
