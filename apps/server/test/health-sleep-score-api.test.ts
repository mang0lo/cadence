import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HealthSnapshot, SleepDebtResponse, SleepNight, SleepNightDetail } from '@cadence/shared';
import { run } from '../src/db/db';
import { addDays } from '../src/lib/time';
import { rebuildSleepNights } from '../src/features/health/sleep';
import { createHealthFixture, type HealthFixture } from './health-fixture';

/**
 * Sleep score, debt and need through the API: 20 Apple Watch nights waking up 2026-03-01 … 2026-03-20 (+01:00), each
 * 6 h 50 min asleep from 23:10 with one 10-minute awakening – the last one two hours later –, a nap, a COROS night on
 * the 21st and a hard training day on the 20th.
 */
let fx: HealthFixture;
const FIRST = '2026-03-01';
const LAST = '2026-03-20';
const MIN = 60;
const H = 3600;
const ASLEEP = 6 * H + 50 * MIN;

function seedNight(wake: string, shiftH = 0): void {
  const prev = addDays(wake, -1);
  const at = (day: string, h: number, m: number) => {
    const hh = h + shiftH;
    const d = hh >= 24 ? addDays(day, 1) : day;
    return `${d}T${String(hh % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+01:00`;
  };
  fx.rec(fx.T.sleep, at(prev, 23, 10), at(wake, 2, 0), { text: 'AsleepCore' });
  fx.rec(fx.T.sleep, at(wake, 2, 0), at(wake, 2, 10), { text: 'Awake' });
  fx.rec(fx.T.sleep, at(wake, 2, 10), at(wake, 3, 10), { text: 'AsleepDeep' });
  fx.rec(fx.T.sleep, at(wake, 3, 10), at(wake, 6, 10), { text: 'AsleepCore' });
}

beforeAll(async () => {
  fx = await createHealthFixture();
  fx.T.sleep = fx.addType(1, 'HKCategoryTypeIdentifierSleepAnalysis', 'category', null, 'duration');
  fx.T.breathing = fx.addType(2, 'HKQuantityTypeIdentifierAppleSleepingBreathingDisturbances', 'quantity', 'count', 'avg');
  // one breathing disturbances value for the night to the 10th, spanning it
  fx.rec(fx.T.breathing, '2026-03-09T23:10:00+01:00', '2026-03-10T06:10:00+01:00', { value: 2.4 });
  for (let d = FIRST; d < LAST; d = addDays(d, 1)) seedNight(d);
  seedNight(LAST, 2);
  fx.rec(fx.T.sleep, '2026-03-15T14:00:00+01:00', '2026-03-15T14:30:00+01:00', { text: 'AsleepCore' });
  run(
    fx.db,
    `INSERT INTO health_external_nights (athlete_id, source, day, asleep_s, deep_s, light_s, rem_s, awake_s)
     VALUES (1, 'COROS', '2026-03-21', 28800, 3600, 21600, 3600, 2100)`,
  );
  // training: an easy run every other day of February, a hard one on the last day
  const effort = (day: string, value: number) =>
    run(
      fx.db,
      `INSERT INTO daily_activity (athlete_id, day, sport, count, duration_s, moving_s, distance_m, elevation_m, energy_kcal, effort)
       VALUES (1, ?, 'run', 1, 3600, 3600, 10000, 0, 600, ?)`,
      [day, value],
    );
  for (let i = 0; i < 14; i++) effort(addDays('2026-02-01', i * 2), 50);
  effort(LAST, 120);
  fx.refreshStats();
  rebuildSleepNights(fx.db, 1, null);
}, 60_000);

afterAll(async () => {
  await fx?.close();
});

describe('sleep scores on the nights', () => {
  it('scores every main night: re-weighted until five nights give a usual bedtime, then 50 + 30 + 20', async () => {
    const nights = await fx.getJson<SleepNight[]>('/api/health/sleep/nights?kind=all');
    const main = nights.filter((n) => n.kind === 'night');
    expect(main.map((n) => n.day)).toHaveLength(21);
    expect(nights.find((n) => n.kind === 'nap')!.score).toBeNull();

    const first = main[0]!.score!;
    expect(first.bedtimeMissing).toBe('baseline');
    expect(first.bedtime).toBeNull();
    // 6 h 50 min of 8 h → 0.915 of the points; one awakening of 10 min costs nothing
    expect(first.duration).toEqual({ points: 65, max: 71, asleepS: ASLEEP, goalS: 8 * H });
    expect(first.interruptions).toEqual({ points: 29, max: 29, awakenings: 1, awakeS: 10 * MIN });
    expect(first.score).toBe(94);

    const sixth = main[5]!.score!;
    expect(sixth.bedtime).toEqual({ points: 30, max: 30, bedtimeMin: -50, usualMin: -50, deviationMin: 0, nights: 5 });
    expect(sixth).toMatchObject({ score: 96, band: 'excellent', duration: { points: 46, max: 50 } });

    // two hours later than usual: no bedtime points
    const late = main.find((n) => n.day === LAST)!.score!;
    expect(late.bedtime).toMatchObject({ points: 0, bedtimeMin: 70, usualMin: -50, deviationMin: 120, nights: 14 });
    expect(late.score).toBe(66);
    expect(late.band).toBe('fair');

    // COROS: no times, no awakenings
    const coros = main.find((n) => n.day === '2026-03-21')!;
    expect(coros.timed).toBe(false);
    expect(coros.score).toMatchObject({
      bedtime: null,
      bedtimeMissing: 'untimed',
      duration: { points: 71, max: 71 },
      interruptions: { awakenings: null, awakeS: 35 * MIN, max: 29 },
    });
  });

  it('gives a range of nights the scores of the whole history (the usual bedtime reaches back before the range)', async () => {
    const all = await fx.getJson<SleepNight[]>('/api/health/sleep/nights');
    const some = await fx.getJson<SleepNight[]>('/api/health/sleep/nights?fromDay=2026-03-19&toDay=2026-03-20');
    expect(some.map((n) => n.day)).toEqual(['2026-03-19', '2026-03-20']);
    expect(some.map((n) => n.score)).toEqual(all.filter((n) => n.day >= '2026-03-19' && n.day <= LAST).map((n) => n.score));
  });

  it('serves the score with the night detail, by day and by id', async () => {
    const list = await fx.getJson<SleepNight[]>('/api/health/sleep/nights');
    const byDay = await fx.getJson<SleepNightDetail>(`/api/health/sleep/night?day=${LAST}`);
    expect(byDay.score).toEqual(list.find((n) => n.day === LAST)!.score);
    const nap = (await fx.getJson<SleepNight[]>('/api/health/sleep/nights?kind=nap'))[0]!;
    expect((await fx.getJson<SleepNightDetail>(`/api/health/sleep/night?id=${nap.id}`)).score).toBeNull();
    expect((await fx.getJson<SleepNightDetail>('/api/health/sleep/night')).day).toBe('2026-03-21');
  });

  it('adds the breathing disturbances of the night to its physiology', async () => {
    expect((await fx.getJson<SleepNightDetail>('/api/health/sleep/night?day=2026-03-10')).physiology.breathing).toBeCloseTo(2.4, 9);
    expect((await fx.getJson<SleepNightDetail>('/api/health/sleep/night?day=2026-03-11')).physiology.breathing).toBeNull();
    expect((await fx.getJson<SleepNightDetail>('/api/health/sleep/night?day=2026-03-21')).physiology.breathing).toBeNull();
  });
});

describe('sleep debt and need', () => {
  it('sums the deficits of the 14 nights up to the latest data day and adds the need of the night after', async () => {
    const r = await fx.getJson<SleepDebtResponse>('/api/health/sleep/debt');
    expect(r.asOf).toBe(LAST);
    expect(r.debt).toMatchObject({ day: LAST, goalS: 8 * H, tracked: 14, debtS: 14 * 70 * MIN });
    expect(r.debt!.nights).toHaveLength(14);
    expect(r.debt!.nights[0]).toEqual({ day: '2026-03-07', asleepS: ASLEEP, balanceS: -70 * MIN, debtS: 70 * MIN });
    // goal + a quarter of the debt (at most 1 h) + 30 min after the hard run on the 20th
    expect(r.need).toEqual({ day: '2026-03-21', needS: 8 * H + H + 30 * MIN, goalS: 8 * H, debtS: H, trainingS: 30 * MIN, load: 120 });
    expect(r.model).toMatchObject({ windowNights: 14, needCapS: H, trainingS: 30 * MIN });
  });

  it('evaluates any day and answers without nights', async () => {
    const early = await fx.getJson<SleepDebtResponse>('/api/health/sleep/debt?day=2026-03-02');
    expect(early.debt).toMatchObject({ tracked: 2, debtS: 2 * 70 * MIN });
    expect(early.need).toMatchObject({ day: '2026-03-03', trainingS: 0, load: null });
    const none = await fx.getJson<SleepDebtResponse>('/api/health/sleep/debt?day=2025-01-01');
    expect(none).toMatchObject({ asOf: LAST, debt: null, need: null });
    expect((await fx.app.inject({ url: '/api/health/sleep/debt?day=2026-02-30' })).statusCode).toBe(400);
  });

  it('puts the last night score, the debt and the need into the snapshot', async () => {
    const snap = await fx.getJson<HealthSnapshot>('/api/health/snapshot');
    expect(snap.sleep).toMatchObject({ day: LAST, goalMin: 480, debtS: 14 * 70 * MIN, needS: 8 * H + H + 30 * MIN });
    expect(snap.sleep!.score).toMatchObject({ score: 66, band: 'fair' });
  });

  it('follows the sleep goal', async () => {
    const put = await fx.app.inject({ method: 'PUT', url: '/api/health/settings', payload: { sleepGoalMin: 420 } });
    expect(put.statusCode).toBe(200);
    const r = await fx.getJson<SleepDebtResponse>('/api/health/sleep/debt');
    // 6 h 50 min against 7 h: 10 min a night
    expect(r.debt!.debtS).toBe(14 * 10 * MIN);
    expect(r.need!.needS).toBe(7 * H + 35 * MIN + 30 * MIN);
    const night = await fx.getJson<SleepNightDetail>('/api/health/sleep/night?day=2026-03-10');
    expect(night.score!.duration).toMatchObject({ points: 50, goalS: 7 * H });
  });
});
