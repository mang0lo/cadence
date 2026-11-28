/**
 * Week and month in review (GET /api/consistency/review): totals against the previous period and the 4-week / 3-month
 * average, by sport, the days with their activities, highlights, records and medals, trophies, new explorer tiles,
 * goals, fitness and health — for finished periods, the running one ("so far") and either week start.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Goal, PeriodReview } from '@cadence/shared';
import { buildApp, migrateAll } from '../src/app';
import { loadConfig } from '../src/config';
import { updateSettings } from '../src/core/settings';
import { openDb, run, type Db } from '../src/db/db';
import { DERIVE_VERSION } from '../src/derive/context';
import { refreshDailyActivity } from '../src/derive/daily';
import { achievementsStep } from '../src/features/consistency/trophies';
import { trainingLoad } from '../src/features/progress/math';
import type { DeriveContext } from '../src/features/types';

let dir: string;
let db: Db;
let app: FastifyInstance;
const TODAY = '2026-11-25'; // a Wednesday; the data ends on Monday 23 Nov
const TZ = 60;

let ext = 0;
function addWorkout(
  day: string,
  hour: number,
  sport: string,
  o: { distanceM?: number; elevationM?: number; durationS?: number; effort?: number; notes?: string; hidden?: boolean } = {},
): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const start = Date.UTC(y, m - 1, d, hour) / 1000 - TZ * 60;
  const duration = o.durationS ?? 3600;
  return run(
    db,
    `INSERT INTO workouts (athlete_id, ext_key, activity_type, sport, start_ts, end_ts, tz_min, duration_s, distance_m,
       elevation_gain_m, effort, notes, hidden, derived_version)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [`k${ext++}`, `HKWorkoutActivityType${sport}`, sport, start, start + duration, TZ, duration, o.distanceM ?? null,
      o.elevationM ?? null, o.effort ?? null, o.notes ?? null, o.hidden ? 1 : 0, DERIVE_VERSION],
  ).lastInsertRowid;
}

const EFFORT_M: Record<string, number> = { '5k': 5000, '10k': 10000, half: 21097.5 };
function addEffort(workoutId: number, effort: string, elapsedS: number) {
  run(
    db,
    `INSERT INTO best_efforts (athlete_id, workout_id, sport, effort, distance_m, elapsed_s, start_offset_s, start_ts)
     SELECT athlete_id, id, sport, ?, ?, ?, 0, start_ts FROM workouts WHERE id = ?`,
    [effort, EFFORT_M[effort]!, elapsedS, workoutId],
  );
}

function addTiles(workoutId: number, z: number, tiles: [number, number][]) {
  for (const [x, y] of tiles)
    run(db, 'INSERT INTO maps_workout_tiles (athlete_id, z, x, y, workout_id) VALUES (1, ?, ?, ?, ?)', [z, x, y, workoutId]);
}

function addMetric(metric: string, day: string, value: number) {
  run(db, 'INSERT INTO daily_metrics (athlete_id, metric, day, value, n) VALUES (1, ?, ?, ?, 1)', [
    `HKQuantityTypeIdentifier${metric}`,
    day,
    value,
  ]);
}

function addNight(day: string, asleepS: number) {
  const wake = Date.parse(`${day}T06:30:00Z`) / 1000;
  run(
    db,
    `INSERT INTO health_sleep_nights (athlete_id, day, kind, bed_ts, wake_ts, in_bed_s, asleep_s) VALUES (1, ?, 'night', ?, ?, ?, ?)`,
    [day, wake - asleepS - 600, wake, asleepS + 600, asleepS],
  );
}

const ctx = (): DeriveContext => ({
  db,
  athleteId: 1,
  workoutIds: 'all',
  sinceDay: null,
  report: () => {},
  checkCancelled: () => {},
  log: () => {},
  changes: { recordTypes: 'all', effortBasis: false, duplicateFlips: [] },
});

async function review(query: string, today = TODAY): Promise<PeriodReview> {
  const res = await app.inject({ url: `/api/consistency/review?${query}&today=${today}` });
  expect(res.statusCode, `${query}: ${res.body.slice(0, 300)}`).toBe(200);
  return res.json<PeriodReview>();
}

const ids: Record<string, number> = {};

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-review-'));
  const config = loadConfig({ CADENCE_DATA_DIR: path.join(dir, 'data'), CADENCE_MODE: 'dev', LOG_LEVEL: 'silent' });
  db = openDb(config.dbPath);
  migrateAll(db);
  // the app first: its start-up derive would estimate the efforts and rebuild the sleep nights of the rows below
  app = await buildApp(config, db, { jobRunner: 'inline' });
  await app.ready();
  // W43 … W46: the weeks before; W47 (16 – 22 Nov) is the week under review; W48 runs
  ids.oct20 = addWorkout('2026-10-20', 7, 'run', { distanceM: 10_000, durationS: 3600, effort: 60 });
  ids.oct28 = addWorkout('2026-10-28', 7, 'swim', { distanceM: 2000, durationS: 3000, effort: 40 });
  ids.nov3 = addWorkout('2026-11-03', 7, 'run', { distanceM: 5000, durationS: 1800, effort: 30 });
  ids.nov10 = addWorkout('2026-11-10', 7, 'run', { distanceM: 8000, durationS: 3000, effort: 50 });
  ids.nov12 = addWorkout('2026-11-12', 7, 'run', { distanceM: 8000, durationS: 3000, effort: 50 });
  ids.nov16 = addWorkout('2026-11-16', 7, 'run', { distanceM: 10_000, durationS: 3600, effort: 70 });
  ids.nov18 = addWorkout('2026-11-18', 17, 'ride', { distanceM: 40_000, elevationM: 400, durationS: 5400, effort: 90 });
  ids.nov19 = addWorkout('2026-11-19', 7, 'run', { distanceM: 5000, durationS: 1500, effort: 40, hidden: true });
  ids.nov21 = addWorkout('2026-11-21', 9, 'run', {
    distanceM: 21_100,
    elevationM: 150,
    durationS: 7200,
    effort: 150,
    notes: '  Felt strong  ',
  });
  ids.nov23 = addWorkout('2026-11-23', 7, 'run', { distanceM: 5000, durationS: 1500, effort: 40 });
  addEffort(ids.oct20, '5k', 1500);
  addEffort(ids.oct20, '10k', 3100);
  addEffort(ids.nov3, '5k', 1550);
  addEffort(ids.nov10, '5k', 1490);
  addEffort(ids.nov12, '5k', 1520);
  addEffort(ids.nov16, '5k', 1495);
  addEffort(ids.nov16, '10k', 3050);
  addEffort(ids.nov21, '5k', 1530);
  addEffort(ids.nov21, '10k', 3150);
  addEffort(ids.nov21, 'half', 7150);
  addTiles(ids.nov10, 14, [[100, 200]]);
  addTiles(ids.nov16, 14, [[100, 200], [101, 200]]);
  addTiles(ids.nov21, 14, [[101, 200], [102, 200]]);
  addTiles(ids.nov19, 14, [[103, 200]]);
  addTiles(ids.nov23, 14, [[102, 200], [104, 200]]);
  addTiles(ids.nov3, 17, [[800, 1600]]);
  addTiles(ids.nov16, 17, [[800, 1600]]);
  addTiles(ids.nov21, 17, [[801, 1600]]);
  addMetric('RestingHeartRate', '2026-11-10', 55);
  addMetric('RestingHeartRate', '2026-11-16', 50);
  addMetric('RestingHeartRate', '2026-11-17', 52);
  addMetric('HeartRateVariabilitySDNN', '2026-11-16', 60);
  addMetric('HeartRateVariabilitySDNN', '2026-11-18', 70);
  addNight('2026-11-11', 6 * 3600);
  addNight('2026-11-17', 7 * 3600);
  addNight('2026-11-18', 8 * 3600);
  run(
    db,
    `INSERT INTO activity_summaries (athlete_id, day, active_energy_kcal, active_energy_goal_kcal, exercise_min, exercise_goal_min,
       stand_hours, stand_goal_hours) VALUES (1, '2026-11-16', 700, 600, 45, 30, 12, 12), (1, '2026-11-17', 650, 600, 10, 30, 12, 12)`,
  );
  refreshDailyActivity(db, 1);
  achievementsStep.run(ctx());
});

afterAll(async () => {
  await app?.close();
  db?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('week and month in review', () => {
  it('opens with the latest finished week: totals, previous week, 4-week average and sports', async () => {
    const r = await review('period=week');
    expect(r).toMatchObject({
      period: 'week',
      key: '2026-W47',
      start: '2026-11-16',
      end: '2026-11-22',
      asOf: '2026-11-23',
      weekStart: 1,
      firstDay: '2026-10-20',
      complete: true,
      previousKey: '2026-W46',
      nextKey: '2026-W48',
      averagePeriods: 4,
    });
    expect(r.totals).toEqual({
      activities: 3,
      activeDays: 3,
      durationS: 16_200,
      distanceM: 71_100,
      elevationM: 550,
      energyKcal: 0,
      effort: 310,
    });
    expect(r.previous).toMatchObject({ activities: 2, activeDays: 2, durationS: 6000, distanceM: 16_000, effort: 100 });
    expect(r.average).toMatchObject({ activities: 1.25, activeDays: 1.25, durationS: 3600, distanceM: 8250 });
    expect(r.bySport.map((s) => s.sport)).toEqual(['run', 'ride', 'swim']);
    expect(r.bySport[0]).toEqual({
      sport: 'run',
      count: 2,
      durationS: 10_800,
      distanceM: 31_100,
      elevationM: 150,
      previous: { count: 2, durationS: 6000, distanceM: 16_000, elevationM: 0 },
      average: { count: 1, durationS: 2850, distanceM: 7750, elevationM: 0 },
    });
    expect(r.bySport[2]).toMatchObject({ sport: 'swim', count: 0, average: { count: 0.25, durationS: 750, distanceM: 500 } });
  });

  it('lists every day with its visible activities and notes, and the highlights', async () => {
    const r = await review('period=week&key=2026-W47');
    expect(r.days.map((d) => d.day)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22']);
    expect(r.days.map((d) => d.workouts.length)).toEqual([1, 0, 1, 0, 0, 1, 0]);
    expect(r.days[5]!.workouts[0]).toMatchObject({ id: ids.nov21, sport: 'run', distanceM: 21_100, effort: 150, notes: 'Felt strong' });
    expect(r.days[0]!.workouts[0]!.notes).toBeNull();
    expect(r.biggest!.id).toBe(ids.nov21);
    expect(r.longest!.id).toBe(ids.nov18);
    expect(r.longestTime!.id).toBe(ids.nov21);
    expect(r.biggestClimb).toMatchObject({ id: ids.nov18, elevationGainM: 400 });
  });

  it('ranks the best efforts at the time they were set: records first, then medals', async () => {
    const r = await review('period=week&key=2026-W47');
    expect(r.efforts.map((e) => [e.effort, e.rank, e.elapsedS, e.previousBestS, e.workout.id])).toEqual([
      ['10k', 1, 3050, 3100, ids.nov16],
      ['half', 1, 7150, null, ids.nov21],
      ['5k', 2, 1495, 1490, ids.nov16],
    ]);
    // the second 5K ever is a silver medal; a week without efforts has none
    expect((await review('period=week&key=2026-W45')).efforts.map((e) => [e.effort, e.rank, e.previousBestS])).toEqual([['5k', 2, 1500]]);
    expect((await review('period=week&key=2026-W44')).efforts).toEqual([]);
  });

  it('counts explorer tiles visited for the first time, trophies, rings, fitness and health', async () => {
    const r = await review('period=week&key=2026-W47');
    // (100, 200) was visited the week before, the hidden activity does not count
    expect(r.explorerTiles).toEqual({ tiles: 2, squadratinhos: 1 });
    expect(r.trophies.length).toBeGreaterThan(0);
    expect(r.trophies.every((a) => a.earnedDay! >= '2026-11-16' && a.earnedDay! <= '2026-11-22')).toBe(true);
    expect(r.trophies.some((a) => a.kind === 'longest' && a.earnedDay === '2026-11-21')).toBe(true);
    expect(r.rings).toEqual({ days: 2, move: 2, exercise: 1, stand: 2, all: 1 });
    expect(r.health.restingHr).toEqual({ value: 51, prev: 55 });
    expect(r.health.hrv).toEqual({ value: 65, prev: null });
    expect(r.health.sleepPerNightMin).toEqual({ value: 450, prev: 360 });
    // the model of Progress → Fitness from the first active day
    const loads = new Array<number>(34).fill(0);
    for (const [i, load] of [[0, 60], [8, 40], [14, 30], [21, 50], [23, 50], [27, 70], [29, 90], [32, 150]] as const) loads[i] = load;
    const model = trainingLoad(loads);
    const r1 = (x: number) => Math.round(x * 10) / 10;
    expect(r.fitness!.start).toEqual({ day: '2026-11-15', ctl: r1(model[26]!.ctl), atl: r1(model[26]!.atl), tsb: r1(model[26]!.tsb) });
    expect(r.fitness!.end).toEqual({ day: '2026-11-22', ctl: r1(model[33]!.ctl), atl: r1(model[33]!.atl), tsb: r1(model[33]!.tsb) });
    expect(r.fitness!.end.ctl).toBeGreaterThan(r.fitness!.start.ctl);
  });

  it('judges the goals of the week and the daily goals', async () => {
    const post = async (payload: object) => {
      const res = await app.inject({ method: 'POST', url: '/api/consistency/goals', payload });
      expect(res.statusCode, res.body).toBe(201);
      return res.json<Goal>();
    };
    const days = await post({ period: 'week', sport: null, metric: 'active_days', target: 3 });
    const runs = await post({ period: 'week', sport: 'run', metric: 'distance', target: 50_000 });
    const daily = await post({ period: 'day', sport: null, metric: 'time', target: 1800 });
    const monthly = await post({ period: 'month', sport: null, metric: 'distance', target: 100_000 });
    let r = await review('period=week&key=2026-W47');
    expect(r.goals.map((g) => g.id)).toEqual([days.id, runs.id, daily.id]);
    expect(r.goals[0]).toMatchObject({ value: 3, hit: true, manual: false, pending: false, days: null });
    expect(r.goals[1]).toMatchObject({ value: 31_100, hit: false, manual: false, pending: false });
    expect(r.goals[2]).toMatchObject({ value: 3, days: 7, hit: false, pending: false });
    // checked off by hand: the week's run goal and Tuesday of the daily goal
    for (const [id, day] of [[runs.id, '2026-11-18'], [daily.id, '2026-11-17']] as const) {
      const res = await app.inject({ method: 'PUT', url: `/api/consistency/goals/${id}/check`, payload: { day, done: true, today: TODAY } });
      expect(res.statusCode, res.body).toBe(200);
    }
    r = await review('period=week&key=2026-W47');
    expect(r.goals[1]).toMatchObject({ hit: true, manual: true });
    expect(r.goals[2]).toMatchObject({ value: 4, days: 7 });
    // the month review judges the monthly goal (and the daily ones)
    const october = await review('period=month&key=2026-10');
    expect(october.goals.map((g) => [g.id, g.value, g.hit])).toEqual([
      [daily.id, 2, false],
      [monthly.id, 12_000, false],
    ]);
  });

  it('reviews the running week so far against the same days of the earlier weeks', async () => {
    const r = await review('period=week&key=2026-W48');
    expect(r).toMatchObject({ complete: false, previousKey: '2026-W47', nextKey: null, averagePeriods: 4 });
    expect(r.days.map((d) => d.day)).toEqual(['2026-11-23']);
    expect(r.totals).toMatchObject({ activities: 1, durationS: 1500 });
    // Mondays only: W47 had its 10 km run, W46 … W44 nothing on Monday
    expect(r.previous).toMatchObject({ activities: 1, durationS: 3600 });
    expect(r.average).toMatchObject({ activities: 0.25, durationS: 900 });
    expect(r.fitness!.end.day).toBe('2026-11-23');
    // a week that has not started by the end of the data is not there yet
    expect((await app.inject({ url: `/api/consistency/review?period=week&key=2026-W49&today=${TODAY}` })).statusCode).toBe(404);
  });

  it('reviews months and stops at the first data', async () => {
    const r = await review('period=month');
    expect(r).toMatchObject({ key: '2026-10', start: '2026-10-01', end: '2026-10-31', complete: true, previousKey: null, nextKey: '2026-11' });
    expect(r.totals).toMatchObject({ activities: 2, activeDays: 2, distanceM: 12_000 });
    expect(r.previous).toBeNull();
    expect(r.average).toBeNull();
    expect(r.averagePeriods).toBe(0);
    const nov = await review('period=month&key=2026-11');
    expect(nov).toMatchObject({ complete: false, previousKey: '2026-10', averagePeriods: 1 });
    // 1 – 23 November against 1 – 23 October
    expect(nov.totals.activities).toBe(7);
    expect(nov.previous).toMatchObject({ activities: 1, distanceM: 10_000 });
  });

  it('compares a running period only with earlier days the data covers', async () => {
    // Monday 26 Oct: the Monday before (19 Oct) lies before the first data (Tuesday 20 Oct)
    const week = await review('period=week&key=2026-W44', '2026-10-26');
    expect(week).toMatchObject({ complete: false, previousKey: '2026-W43', previous: null, average: null, averagePeriods: 0 });
    // 1 – 5 November: 1 – 5 October lies before the first data as well
    const month = await review('period=month&key=2026-11', '2026-11-05');
    expect(month).toMatchObject({ complete: false, previousKey: '2026-10', previous: null, average: null, averagePeriods: 0 });
    expect(month.totals.activities).toBe(1);
    expect(month.bySport.every((s) => s.previous.count === 0 && s.average.count === 0)).toBe(true);
    // from the first data day on the days before count again (W44 as of Tuesday: 20 Oct had its run)
    expect(await review('period=week&key=2026-W44', '2026-10-27')).toMatchObject({ previous: { activities: 1 }, averagePeriods: 1 });
  });

  it('answers a today before every reviewable period with a 400', async () => {
    for (const q of ['period=month&today=1970-01-01', 'period=week&today=1970-01-01'])
      expect((await app.inject({ url: `/api/consistency/review?${q}` })).statusCode, q).toBe(400);
  });

  it('follows the athlete week start and refuses keys that name no period', async () => {
    for (const q of ['period=week&key=2026-W60', 'period=week&key=2026-11', 'period=month&key=2026-13', 'period=month&key=2026-W47', 'period=year', 'period=week&key=26-W01'])
      expect((await app.inject({ url: `/api/consistency/review?${q}&today=${TODAY}` })).statusCode, q).toBe(400);
    updateSettings(db, 1, { weekStart: 0 });
    try {
      const r = await review('period=week');
      // Sunday weeks: 22 – 28 Nov is still running, so 15 – 21 Nov (its Wednesday is in the 46th week of the year)
      expect(r).toMatchObject({ key: '2026-W46', start: '2026-11-15', end: '2026-11-21', weekStart: 0, complete: true });
      expect(r.totals.activities).toBe(3);
    } finally {
      updateSettings(db, 1, { weekStart: 1 });
    }
  });
});
