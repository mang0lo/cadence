import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ImportJob, Page, TrophiesResponse, TrophyDetail, WorkoutSummary } from '@cadence/shared';
import { buildApp, migrateAll } from '../src/app';
import { loadConfig } from '../src/config';
import { openDb, run, type Db } from '../src/db/db';
import { DERIVE_VERSION } from '../src/derive/context';
import { refreshDailyActivity } from '../src/derive/daily';
import { trophyDetail } from '../src/features/consistency/trophies';
import { skiDay, writeSkiExport } from './ski-fixture';

/**
 * GET /api/consistency/trophies/:key: a trophy and what counts for it, from the same rules as the trophy — start times
 * in each activity's own time zone (also across the change to and from summer time), no hidden or duplicate activity,
 * multisport legs, paging, and no lift ride among the climbing.
 */
let dir: string;
let db: Db;
let app: FastifyInstance;

let ext = 0;
/** A workout starting at local wall-clock `time` on `day`, `tzMin` east of UTC (Vienna: 60 in winter, 120 in summer). */
function addWorkout(
  day: string,
  time: string,
  tzMin: number,
  sport: string,
  o: { distanceM?: number; elevationM?: number; hidden?: boolean; duplicateOf?: number; athleteId?: number; name?: string } = {},
): number {
  const start = Date.parse(`${day}T${time}:00Z`) / 1000 - tzMin * 60;
  return Number(
    run(
      db,
      `INSERT INTO workouts (athlete_id, ext_key, name, activity_type, sport, start_ts, end_ts, tz_min, duration_s, distance_m,
         elevation_gain_m, hidden, duplicate_of, derived_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 3600, ?, ?, ?, ?, ?)`,
      [o.athleteId ?? 1, `k${ext++}`, o.name ?? '', `HKWorkoutActivityType${sport}`, sport, start, start + 3600, tzMin, o.distanceM ?? null,
        o.elevationM ?? null, o.hidden ? 1 : 0, o.duplicateOf ?? null, DERIVE_VERSION],
    ).lastInsertRowid,
  );
}

function addLeg(workoutId: number, idx: number, sport: string, startOffsetS: number, stat: string, distanceM: number) {
  run(
    db,
    `INSERT INTO workout_activities (workout_id, idx, activity_type, sport, start_ts, end_ts, duration_s, stats)
     SELECT id, ?, ?, ?, start_ts + ?, start_ts + ? + 1200, 1200, ? FROM workouts WHERE id = ?`,
    [idx, `HKWorkoutActivityType${sport}`, sport, startOffsetS, startOffsetS, JSON.stringify([{ type: stat, sum: distanceM }]), workoutId],
  );
}

async function getJson<T>(url: string): Promise<T> {
  const res = await app.inject({ url });
  expect(res.statusCode, `${url}: ${res.body.slice(0, 300)}`).toBe(200);
  return res.json<T>();
}
const detail = (key: string, query = '') => getJson<TrophyDetail>(`/api/consistency/trophies/${key}${query}`);
const localHour = (a: { startTs: number; tzMin: number }) => Math.floor((((a.startTs + a.tzMin * 60) % 86400) + 86400) % 86400 / 3600);

const ids: Record<string, number> = {};

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-trophy-detail-'));
  const config = loadConfig({ CADENCE_DATA_DIR: path.join(dir, 'data'), CADENCE_MODE: 'dev', LOG_LEVEL: 'silent' });
  db = openDb(config.dbPath);
  migrateAll(db);
  app = await buildApp(config, db, { jobRunner: 'inline' });
  await app.ready();
  // early starts around the changes of 2026 (summer time from 29 March, winter time from 25 October)
  ids.winter = addWorkout('2026-03-21', '06:30', 60, 'run', { distanceM: 8000, name: 'Before sunrise' });
  ids.lastWinter = addWorkout('2026-03-28', '06:45', 60, 'run', { distanceM: 6000 });
  ids.firstSummer = addWorkout('2026-03-29', '06:15', 120, 'walk', { distanceM: 3000 });
  ids.late = addWorkout('2026-04-04', '07:10', 120, 'ride', { distanceM: 30_000 }); // 06:10 in winter time: no early start
  ids.hidden = addWorkout('2026-04-05', '06:00', 120, 'run', { distanceM: 42_195, hidden: true });
  ids.duplicate = addWorkout('2026-04-06', '06:00', 120, 'run', { distanceM: 42_195, duplicateOf: ids.late });
  ids.half = addWorkout('2026-05-10', '09:00', 120, 'run', { distanceM: 21_100, elevationM: 150 });
  ids.night = addWorkout('2026-05-01', '22:30', 120, 'yoga');
  ids.lastSummer = addWorkout('2026-10-24', '06:50', 120, 'run', { distanceM: 5000 });
  ids.firstWinter = addWorkout('2026-10-25', '06:30', 60, 'run', { distanceM: 5000 });
  // an Olympic triathlon recorded as one multisport workout
  ids.tri = addWorkout('2026-06-14', '08:00', 120, 'multisport', { distanceM: 51_500, name: 'City triathlon' });
  addLeg(ids.tri, 0, 'swim', 0, 'HKQuantityTypeIdentifierDistanceSwimming', 1500);
  addLeg(ids.tri, 1, 'transition', 1300, 'HKQuantityTypeIdentifierDistanceWalkingRunning', 300);
  addLeg(ids.tri, 2, 'ride', 1700, 'HKQuantityTypeIdentifierDistanceCycling', 40_100);
  addLeg(ids.tri, 3, 'run', 5600, 'HKQuantityTypeIdentifierDistanceWalkingRunning', 10_050);
  // another athlete's early start
  run(db, "INSERT INTO athletes (id, name) VALUES (2, 'Other')");
  ids.other = addWorkout('2026-03-22', '05:30', 60, 'run', { athleteId: 2, distanceM: 50_000 });
  refreshDailyActivity(db, 1);
  refreshDailyActivity(db, 2);
});

afterAll(async () => {
  await app?.close();
  db?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('what counts for a trophy', () => {
  it('lists the early starts by each activity’s own time zone, across summer time, without hidden or duplicates', async () => {
    const d = await detail('early_bird.1');
    expect(d).toMatchObject({ unit: 'activity', basis: 'counted', run: null, earningIndex: 0, total: 5, limit: 50, offset: 0 });
    expect(d.achievement).toMatchObject({ key: 'early_bird.1', earned: true, earnedDay: '2026-03-21', progress: 5 });
    expect(d.achievement.workout).toMatchObject({ id: ids.winter, name: 'Before sunrise', tzMin: 60 });
    expect(d.items.map((e) => [e.activities[0]!.id, e.total, e.earning])).toEqual([
      [ids.winter, 1, true],
      [ids.lastWinter, 2, false],
      [ids.firstSummer, 3, false],
      [ids.lastSummer, 4, false],
      [ids.firstWinter, 5, false],
    ]);
    for (const e of d.items) {
      const a = e.activities[0]!;
      expect(localHour(a)).toBeGreaterThanOrEqual(4);
      expect(localHour(a)).toBeLessThan(7);
      expect(e.day).toBe(new Date((a.startTs + a.tzMin * 60) * 1000).toISOString().slice(0, 10));
    }
    expect(d.items[2]!.activities[0]).toMatchObject({ sport: 'walk', tzMin: 120, distanceM: 3000, leg: null });
    const ten = await detail('early_bird.10');
    expect(ten).toMatchObject({ total: 5, earningIndex: null, achievement: { earned: false, earnedDay: null, workout: null, progress: 5 } });
  });

  it('pages long lists', async () => {
    const page = await detail('activities.1', '?limit=3&offset=3');
    expect(page).toMatchObject({ total: 9, limit: 3, offset: 3, earningIndex: 0 });
    expect(page.items.map((e) => e.total)).toEqual([4, 5, 6]);
    expect((await detail('activities.1', '?offset=8')).items.map((e) => e.activities[0]!.id)).toEqual([ids.firstWinter]);
    expect((await detail('activities.1', '?offset=20')).items).toEqual([]);
    for (const q of ['?limit=0', '?limit=501', '?offset=-1', '?limit=abc'])
      expect((await app.inject({ url: `/api/consistency/trophies/activities.1${q}` })).statusCode, q).toBe(400);
  });

  it('marks every page of one list alike, and a list changed by the history apart', async () => {
    const pages = await Promise.all(['?limit=3', '?limit=3&offset=3', '?limit=3&offset=6'].map((q) => detail('activities.1', q)));
    expect(new Set(pages.map((p) => p.fingerprint)).size).toBe(1);
    const before = pages[0]!.fingerprint;
    const distance = (await detail('sport_distance.run.100000')).fingerprint;
    try {
      // another name changes the rows, not the list
      run(db, "UPDATE workouts SET name = 'Renamed' WHERE id = ?", [ids.lastWinter]);
      expect((await detail('activities.1', '?limit=3')).fingerprint).toBe(before);
      // a hidden activity, or the same activities with another distance (the recompute after an update)
      run(db, 'UPDATE workouts SET hidden = 1 WHERE id = ?', [ids.lastWinter]);
      expect((await detail('activities.1', '?limit=3')).fingerprint).not.toBe(before);
      run(db, 'UPDATE workouts SET hidden = 0 WHERE id = ?', [ids.lastWinter]);
      expect((await detail('activities.1', '?limit=3')).fingerprint).toBe(before);
      run(db, 'UPDATE workouts SET distance_m = 6100 WHERE id = ?', [ids.lastWinter]);
      expect((await detail('sport_distance.run.100000')).fingerprint).not.toBe(distance);
    } finally {
      // the other tests' history (the stored trophies were computed from it)
      run(db, "UPDATE workouts SET name = '', hidden = 0, distance_m = 6000 WHERE id = ?", [ids.lastWinter]);
    }
    expect((await detail('sport_distance.run.100000')).fingerprint).toBe(distance);
  });

  it('answers 404 for a trophy the athlete does not have', async () => {
    for (const key of ['nope', 'early_bird.2', 'sport_distance.row.100000', 'move_streak.7']) {
      const res = await app.inject({ url: `/api/consistency/trophies/${key}` });
      expect(res.statusCode, key).toBe(404);
      expect(res.json<{ error: { code: string } }>().error.code).toBe('not_found');
    }
  });

  it('lists the legs of a multisport triathlon and single distances from legs', async () => {
    const tri = await detail('triathlon.51500');
    expect(tri).toMatchObject({ unit: 'tri_day', basis: 'qualifying', earningIndex: 0, total: 1 });
    expect(tri.achievement).toMatchObject({ earned: true, earnedDay: '2026-06-14', workout: { id: ids.tri, name: 'City triathlon' } });
    expect(tri.items[0]!.activities.map((a) => [a.id, a.sport, a.leg])).toEqual([
      [ids.tri, 'multisport', { sport: 'swim', distanceM: 1500 }],
      [ids.tri, 'multisport', { sport: 'ride', distanceM: 40_100 }],
      [ids.tri, 'multisport', { sport: 'run', distanceM: 10_050 }],
    ]);
    const tenK = await detail('longest.run.10000');
    expect(tenK.basis).toBe('qualifying');
    expect(tenK.items.map((e) => [e.activities[0]!.id, e.value, e.activities[0]!.leg?.sport ?? null, e.earning])).toEqual([
      [ids.half, 21_100, null, true],
      [ids.tri, 10_050, 'run', false],
    ]);
    // the hidden and the duplicate marathon do not count: the half marathon is the best so far
    const marathon = await detail('longest.run.42195');
    expect(marathon).toMatchObject({ basis: 'best', total: 1, earningIndex: null, achievement: { earned: false, progress: 21_100 } });
    expect(marathon.items[0]!.activities[0]!.id).toBe(ids.half);
  });

  it('agrees with every trophy of the trophy page', async () => {
    const t = await getJson<TrophiesResponse>('/api/consistency/trophies?today=2026-11-30');
    expect(t.achievements.length).toBeGreaterThan(30);
    for (const a of t.achievements) {
      const d = await detail(a.key, '?limit=500');
      expect(d.achievement, a.key).toEqual(a);
      expect(d.items.filter((e) => e.earning).length, a.key).toBe(a.earned ? 1 : 0);
      if (a.workout) expect(d.items[d.earningIndex!]!.activities.map((x) => x.id), a.key).toContain(a.workout.id);
    }
  });

  it('only ever lists the athlete’s own activities', () => {
    const own = trophyDetail(db, 1, 'early_bird.1', { limit: 50, offset: 0 })!;
    expect(own.items.flatMap((e) => e.activities.map((a) => a.id))).not.toContain(ids.other);
    const other = trophyDetail(db, 2, 'early_bird.1', { limit: 50, offset: 0 })!;
    expect(other.items.map((e) => e.activities[0]!.id)).toEqual([ids.other]);
    expect(trophyDetail(db, 2, 'triathlon.51500', { limit: 50, offset: 0 })).toBeNull();
  });
});

describe('a ski day among the climbing', () => {
  const day = skiDay();
  let skiDir: string;
  let skiDb: Db;
  let skiApp: FastifyInstance;

  beforeAll(async () => {
    skiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-trophy-ski-'));
    const folder = writeSkiExport(skiDir, day);
    const config = loadConfig({
      CADENCE_DATA_DIR: path.join(skiDir, 'data'),
      CADENCE_MODE: 'dev',
      CADENCE_ALLOW_LOCAL_IMPORT: '1',
      LOG_LEVEL: 'silent',
    });
    skiDb = openDb(config.dbPath);
    migrateAll(skiDb);
    skiApp = await buildApp(config, skiDb, { jobRunner: 'inline' });
    await skiApp.ready();
    const res = await skiApp.inject({ method: 'POST', url: '/api/import/local', payload: { path: folder } });
    expect(res.statusCode, res.body).toBeLessThan(300);
    const jobId = res.json<ImportJob>().id;
    for (const t0 = Date.now(); ; ) {
      const job = (await skiApp.inject({ url: `/api/import/jobs/${jobId}` })).json<ImportJob>();
      if (job.status === 'done') break;
      if (job.status === 'failed' || Date.now() - t0 > 60_000) throw new Error(`import ${job.status}: ${job.error}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  }, 120_000);

  afterAll(async () => {
    await skiApp?.close();
    skiDb?.close();
    fs.rmSync(skiDir, { recursive: true, force: true });
  });

  it('lists no lift ride as climbing', async () => {
    const list = (await skiApp.inject({ url: '/api/workouts' })).json<Page<WorkoutSummary>>();
    expect(list.total).toBe(1);
    const ski = list.items[0]!;
    const res = await skiApp.inject({ url: '/api/consistency/trophies/elevation.1000' });
    expect(res.statusCode, res.body).toBe(200);
    const d = res.json<TrophyDetail>();
    expect(d.achievement.progress).toBeLessThan(day.truth.climbM + 40);
    expect(d.achievement.progress).toBeLessThan(day.truth.liftGainM / 10);
    // the ski day counts with what was climbed outside the lifts, as on its own page
    for (const e of d.items) {
      expect(e.value!).toBeLessThan(day.truth.climbM + 40);
      expect(e.activities[0]).toMatchObject({ id: ski.id, sport: ski.sport, elevationGainM: ski.elevationGainM });
      expect(e.value).toBe(ski.elevationGainM);
    }
    expect(d.total).toBe(ski.elevationGainM ? 1 : 0);
  });
});
