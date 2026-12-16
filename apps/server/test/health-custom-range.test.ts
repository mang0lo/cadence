import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DailyMetric, HeartEvent, MetricSeries } from '@cadence/shared';
import { addDays } from '../src/lib/time';
import { createHealthFixture, type HealthFixture } from './health-fixture';

/**
 * A custom time range of the heart, body and metric pages (`?range=custom&from=…&to=…` in the web app) is sent to the
 * same endpoints as the presets, as `fromDay` / `toDay`: every endpoint keeps to those days, groups them by day, week or
 * month, and refuses a range whose start is after its end.
 */
let fx: HealthFixture;
const HR = 'HKQuantityTypeIdentifierHeartRate';
const RHR = 'HKQuantityTypeIdentifierRestingHeartRate';
const FIRST = '2025-01-01';
const DAYS = 120; // 2025-01-01 … 2025-04-30
const daily = <T>(query: string) => fx.getJson<Record<string, T[]>>(`/api/health/daily?metrics=${HR},${RHR}&${query}`);
const series = (query: string) => fx.getJson<MetricSeries>(`/api/health/metric/series?type=HeartRate&${query}`);

beforeAll(async () => {
  fx = await createHealthFixture();
  fx.T.hr = fx.addType(1, HR, 'quantity', 'count/min', 'avg');
  fx.T.rhr = fx.addType(2, RHR, 'quantity', 'count/min', 'avg');
  fx.T.high = fx.addType(3, 'HKCategoryTypeIdentifierHighHeartRateEvent', 'category', null, 'duration');
  for (let i = 0; i < DAYS; i++) {
    const day = addDays(FIRST, i);
    // the value counts the days: day i has i, so a mean says which days were taken
    fx.daily(HR, day, i, { min: i - 10, max: i + 10, n: 100 });
    fx.daily(RHR, day, 50 + (i % 7));
  }
  fx.rec(fx.T.high!, '2025-02-10T18:00:00+01:00', '2025-02-10T18:10:00+01:00', { text: 'NotApplicable' });
  fx.rec(fx.T.high!, '2025-03-20T18:00:00+01:00', '2025-03-20T18:10:00+01:00', { text: 'NotApplicable' });
  fx.refreshStats();
}, 60_000);

afterAll(async () => {
  await fx?.close();
});

describe('health: a custom range of days', () => {
  it('returns the daily values of exactly the days asked for', async () => {
    const d = await daily<DailyMetric>('fromDay=2025-02-03&toDay=2025-02-09');
    expect(d[HR]!.map((x) => x.day)).toEqual(['2025-02-03', '2025-02-04', '2025-02-05', '2025-02-06', '2025-02-07', '2025-02-08', '2025-02-09']);
    expect(d[RHR]).toHaveLength(7);
    // a single day is a range too
    expect((await daily<DailyMetric>('fromDay=2025-03-01&toDay=2025-03-01'))[HR]!.map((x) => x.value)).toEqual([59]);
  });

  it('lists the heart notifications of the range only', async () => {
    const ev = await fx.getJson<HeartEvent[]>('/api/health/heart/events?fromDay=2025-02-01&toDay=2025-02-28');
    expect(ev.map((e) => e.type)).toEqual(['high']);
    expect(await fx.getJson<HeartEvent[]>('/api/health/heart/events?fromDay=2025-02-11&toDay=2025-03-19')).toEqual([]);
  });

  it('groups a range by week and month without the days outside it', async () => {
    // 2025-01-15 (Wednesday) … 2025-03-10 (Monday); weeks start on Monday
    const weeks = await series('fromDay=2025-01-15&toDay=2025-03-10&agg=week');
    expect(weeks).toMatchObject({ agg: 'week', fromDay: '2025-01-15', toDay: '2025-03-10' });
    const first = weeks.points[0]!;
    const last = weeks.points[weeks.points.length - 1]!;
    expect(first).toMatchObject({ key: '2025-01-13', days: 5, value: 16 }); // Wed 15 … Sun 19 = days 14 … 18
    expect(last).toMatchObject({ key: '2025-03-10', days: 1, value: 68 });
    expect(weeks.points).toHaveLength(9);

    const months = await series('fromDay=2025-01-15&toDay=2025-03-10&agg=month');
    expect(months.points.map((p) => [p.key, p.days])).toEqual([
      ['2025-01-01', 17],
      ['2025-02-01', 28],
      ['2025-03-01', 10],
    ]);
    expect(months.points[0]!.value).toBe(22); // days 14 … 30
    expect(months.stats).toMatchObject({ days: 55, min: 4, max: 78, firstDay: '2025-01-15', latestDay: '2025-03-10' });
  });

  it('answers a range outside the data with nothing, not an error', async () => {
    expect((await daily<DailyMetric>('fromDay=2024-01-01&toDay=2024-12-31'))[HR]).toEqual([]);
    const s = await series('fromDay=2025-06-01&toDay=2025-06-30&agg=week');
    expect(s.points).toEqual([]);
    expect(s.stats.days).toBe(0);
  });

  it('refuses a range whose start is after its end on every endpoint the pages use', async () => {
    const reversed = 'fromDay=2025-03-01&toDay=2025-02-01';
    for (const url of [
      `/api/health/daily?metrics=${HR}&${reversed}`,
      `/api/health/heart/events?${reversed}`,
      `/api/health/metric/series?type=HeartRate&agg=week&${reversed}`,
      `/api/health/metric/samples?type=HeartRate&${reversed}`,
      `/api/health/metric/sources?type=HeartRate&${reversed}`,
      `/api/health/body/blood-pressure?${reversed}`,
    ]) {
      const res = await fx.app.inject({ url });
      expect(res.statusCode, url).toBe(400);
      expect(res.json(), url).toMatchObject({ error: { code: 'invalid_request' } });
    }
  });
});
