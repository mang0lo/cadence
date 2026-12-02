/**
 * COROS rings and the stored trophies: the Trophies page and the reviews read the trophies a derive stored
 * (consistency_achievements), the trophy page evaluates its trophy on every request. A COROS sync that changes the
 * rings shown in activity_summaries queues a light derive, so the two agree again once it ran.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ImportJob, TrophiesResponse, TrophyDetail } from '@cadence/shared';
import { buildApp, migrateAll } from '../src/app';
import { loadConfig } from '../src/config';
import { updateSettings } from '../src/core/settings';
import { openDb, run, type Db } from '../src/db/db';
import { DERIVE_VERSION } from '../src/derive/context';
import { storeCorosRings } from '../src/features/connect/coros-health';
import { readAchievements, recomputeAchievements } from '../src/features/consistency/trophies';
import { JobManager } from '../src/import/jobs';
import { claimScope, pendingScope, releaseClaim } from '../src/import/scope';
import type { MobileDay } from '../src/features/connect/coros-mobile';
import { CorosSync } from '../src/features/connect/coros-sync';

let dir: string;
let db: Db;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-coros-trophies-'));
  db = openDb(path.join(dir, 'cadence.db'));
  migrateAll(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const today = new Date().toISOString().slice(0, 10);
const ymd = (day: string) => Number(day.replace(/-/g, ''));
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
/** One day of the COROS app's calendar with goals of 600 kcal / 30 min (COROS' share: whole percent, at most 100). */
const cal = (day: string, kcal: number, min: number): MobileDay => ({
  happenDay: ymd(day),
  calendarData: {
    calorie: kcal * 1000,
    calorieStandardRate: Math.min(100, Math.floor((kcal * 100) / 600)),
    motionTime: min * 60,
    motionTimeStandardRate: Math.min(100, Math.floor((min * 100) / 30)),
  },
});

describe('COROS rings: from which day the stored trophies are out of date', () => {
  it('reports the first day whose rings changed for the trophies: closed, opened, doubled, the first rings', () => {
    updateSettings(db, 1, { watch: 'coros' });
    // the first rings, open ones too: the catalog gets its ring trophies
    const days = [cal('2026-06-02', 300, 10), cal('2026-06-01', 450, 15)];
    expect(storeCorosRings(db, 1, days)).toEqual({ days: 2, changedFrom: '2026-06-01' });
    // the same values again
    expect(storeCorosRings(db, 1, days)).toEqual({ days: 2, changedFrom: null });
    // the next sync of the second day: more calories and minutes, both rings still open
    const day2 = (kcal: number, min: number) =>
      storeCorosRings(db, 1, [cal('2026-06-01', 450, 15), cal('2026-06-02', kcal, min)]).changedFrom;
    expect(day2(550, 25)).toBeNull();
    // the Move ring closes (goal 600 kcal), grows (still once), doubles, and Exercise closes
    expect(day2(650, 25)).toBe('2026-06-02');
    expect(day2(900, 25)).toBeNull();
    expect(day2(1250, 25)).toBe('2026-06-02');
    expect(day2(1400, 25)).toBeNull();
    expect(day2(1400, 35)).toBe('2026-06-02');
    // the Move ring of the day before closes as well (COROS counted more there): from that day
    expect(storeCorosRings(db, 1, [cal('2026-06-01', 650, 15), cal('2026-06-02', 1400, 35)]).changedFrom).toBe(
      '2026-06-01',
    );
  });

  it("reports nothing while Apple's rings are shown, and the day COROS' rings take their place", () => {
    run(
      db,
      `INSERT INTO activity_summaries (athlete_id, day, active_energy_kcal, active_energy_goal_kcal, exercise_min,
         exercise_goal_min, stand_hours, stand_goal_hours) VALUES (1, '2026-06-01', 512.5, 500, 41, 30, 11, 12)`,
    );
    updateSettings(db, 1, { watch: 'apple' });
    expect(storeCorosRings(db, 1, [cal('2026-06-01', 300, 10)])).toEqual({ days: 1, changedFrom: null });
    expect(storeCorosRings(db, 1, [cal('2026-06-01', 650, 35)])).toEqual({ days: 1, changedFrom: null });
    // a day without Apple's rings shows COROS': open rings there are no news for the trophies, a closed one is
    const open = [cal('2026-06-01', 300, 10), cal('2026-06-02', 300, 10)];
    expect(storeCorosRings(db, 1, open)).toEqual({ days: 2, changedFrom: null });
    const both = [cal('2026-06-01', 300, 10), cal('2026-06-02', 650, 10)];
    expect(storeCorosRings(db, 1, both)).toEqual({ days: 2, changedFrom: '2026-06-02' });
    // the watch's own data preferred (Settings → My watch): COROS' open rings replace Apple's closed Move and Exercise
    updateSettings(db, 1, { watch: 'coros' });
    expect(storeCorosRings(db, 1, both)).toEqual({ days: 2, changedFrom: '2026-06-01' });
    // and Apple's come back when Apple is preferred again
    updateSettings(db, 1, { watch: 'apple' });
    expect(storeCorosRings(db, 1, both)).toEqual({ days: 2, changedFrom: '2026-06-01' });
    // COROS' rings replace Apple's with the same rings closed (Stand is open in both): nothing for the trophies
    updateSettings(db, 1, { watch: 'coros' });
    expect(storeCorosRings(db, 1, [cal('2026-06-01', 650, 35), cal('2026-06-02', 650, 10)])).toEqual({
      days: 2,
      changedFrom: null,
    });
  });

  it('notes that day in the pending changes, together with the rings', () => {
    updateSettings(db, 1, { watch: 'coros' });
    const pending = () => (pendingScope(db, 1).empty ? null : pendingScope(db, 1).sinceDay('none'));
    storeCorosRings(db, 1, [cal('2026-06-01', 450, 15), cal('2026-06-02', 300, 10)]);
    expect(pending()).toBe('2026-06-01');
    // a derive took it
    claimScope(db, 1);
    releaseClaim(db, 1);
    // new values that close no ring: nothing to note
    storeCorosRings(db, 1, [cal('2026-06-01', 450, 15), cal('2026-06-02', 500, 20)]);
    expect(pending()).toBeNull();
    storeCorosRings(db, 1, [cal('2026-06-01', 450, 15), cal('2026-06-02', 650, 20)]);
    expect(pending()).toBe('2026-06-02');
  });

  it("reports the day whose closed Stand ring goes when COROS' rings are shown (COROS has none)", () => {
    run(
      db,
      `INSERT INTO activity_summaries (athlete_id, day, active_energy_kcal, active_energy_goal_kcal, exercise_min,
         exercise_goal_min, stand_hours, stand_goal_hours) VALUES (1, '2026-06-01', 700, 600, 35, 30, 12, 12)`,
    );
    updateSettings(db, 1, { watch: 'apple' });
    const day = [cal('2026-06-01', 650, 35)];
    expect(storeCorosRings(db, 1, day).changedFrom).toBeNull();
    // the watch's own data preferred: Move and Exercise stay closed, the Stand ring (and the perfect day) is gone
    updateSettings(db, 1, { watch: 'coros' });
    expect(storeCorosRings(db, 1, day).changedFrom).toBe('2026-06-01');
    // and comes back with Apple's rings
    updateSettings(db, 1, { watch: 'apple' });
    expect(storeCorosRings(db, 1, day).changedFrom).toBe('2026-06-01');
  });

  it('never leaves out a change of the trophies (the trophy rules on random rings as the oracle)', () => {
    // the trophies a derive stores for the rings in activity_summaries (no workouts)
    const trophies = () => {
      recomputeAchievements(db, 1);
      return readAchievements(db, 1)
        .map((a) => `${a.key} ${a.progress} ${a.earnedDay}`)
        .join('\n');
    };
    // the same pseudo-random rings on every run (mulberry32)
    let seed = 20261202;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
    // around 1, 1.5, 2 and 3 times the goals of 600 kcal and 30 min (rules on other shares would show up)
    const kcal = [0, 120, 300, 590, 600, 610, 900, 1190, 1200, 1210, 1500, 1790, 1800, 1810];
    const min = [0, 5, 10, 29, 30, 31, 45, 59, 60, 61, 75, 89, 90, 91];
    const days = Array.from({ length: 10 }, (_, i) => addDays('2026-06-01', i));
    updateSettings(db, 1, { watch: 'coros' });
    let before = trophies();
    let reported = 0;
    let quiet = 0;
    for (let round = 0; round < 300; round++) {
      if (round === 100) {
        // an Apple import: rings with Stand on two days, one of them by Move time
        run(
          db,
          `INSERT INTO activity_summaries (athlete_id, day, active_energy_kcal, active_energy_goal_kcal, move_time_min,
             move_time_goal_min, exercise_min, exercise_goal_min, stand_hours, stand_goal_hours)
           VALUES (1, '2026-06-03', 1250.5, 600, NULL, NULL, 31, 30, 12, 12), (1, '2026-06-06', 300, 600, 45, 30, 20, 30, 9, 12)
           ON CONFLICT (athlete_id, day) DO UPDATE SET active_energy_kcal = excluded.active_energy_kcal,
             active_energy_goal_kcal = excluded.active_energy_goal_kcal, move_time_min = excluded.move_time_min,
             move_time_goal_min = excluded.move_time_goal_min, exercise_min = excluded.exercise_min,
             exercise_goal_min = excluded.exercise_goal_min, stand_hours = excluded.stand_hours,
             stand_goal_hours = excluded.stand_goal_hours`,
        );
        before = trophies();
      }
      // Settings → My watch now and then
      if (round > 100 && random() < 0.1) updateSettings(db, 1, { watch: random() < 0.5 ? 'coros' : 'apple' });
      const from = Math.floor(random() * days.length);
      const span = days.slice(from, from + 1 + Math.floor(random() * 4));
      const r = storeCorosRings(db, 1, span.map((d) => cal(d, pick(kcal), pick(min))));
      const after = trophies();
      if (after !== before) {
        expect(span, `round ${round}: the trophies changed`).toContain(r.changedFrom);
        reported++;
      } else if (r.changedFrom === null) quiet++;
      before = after;
    }
    // both came up often (other syncs closed or opened a ring without changing a trophy: reported, no harm)
    expect(reported).toBeGreaterThan(100);
    expect(quiet).toBeGreaterThan(15);
  });
});

describe('COROS sync → Trophies page', () => {
  let app: FastifyInstance;
  /** Days the fake COROS app reports with both rings closed (700 kcal, 40 min, COROS' share capped at 100 %). */
  const closed = new Set<string>();

  const ok = (data: unknown) => new Response(JSON.stringify({ result: '0000', message: 'OK', data }));
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'apieu.coros.com') {
      if (url.pathname === '/coros/user/login') return ok({ accessToken: 'm-1' });
      if (url.pathname === '/coros/data/statistic/daily') {
        const body = JSON.parse(String(init!.body));
        const rows = [...closed].filter((d) => ymd(d) >= body.startTime && ymd(d) <= body.endTime);
        return ok({
          statisticData: {
            dayDataList: rows.map((d) => ({
              happenDay: ymd(d),
              ...(body.dataType[0] === 12
                ? { calendarData: { calorie: 700_000, calorieStandardRate: 100, motionTime: 2400, motionTimeStandardRate: 100 } }
                : {}),
            })),
          },
        });
      }
    }
    switch (url.pathname) {
      case '/account/login':
        return ok({ accessToken: 'tok', userId: '42', nickname: 'Runner' });
      case '/activity/query':
        return ok({ count: 0, totalPage: 0, pageNumber: 1, dataList: [] });
      case '/analyse/dayDetail/query':
        return ok({ dayList: [] });
      case '/dashboard/detail/query':
        return ok({ detailList: [] });
      default:
        return new Response('not found', { status: 404 });
    }
  }) as typeof fetch;

  async function getJson<T>(url: string): Promise<T> {
    const res = await app.inject({ url });
    expect(res.statusCode, `${url}: ${res.body.slice(0, 300)}`).toBe(200);
    return res.json<T>();
  }
  /** The sync, then the jobs it queued (they run on this thread). */
  async function syncAndWait(sync: CorosSync): Promise<void> {
    expect(await sync.start(1)).toMatchObject({ state: 'done', error: null });
    for (let i = 0; i < 1000 && app.jobs.busy(1); i++) await new Promise((r) => setTimeout(r, 10));
    expect(app.jobs.busy(1)).toBe(false);
  }
  const stored = async (key: string) => {
    const a = (await getJson<TrophiesResponse>('/api/consistency/trophies')).achievements.find((x) => x.key === key)!;
    return { earned: a.earned, day: a.earnedDay, progress: a.progress, isNew: a.isNew };
  };
  const live = async (key: string) => {
    const a = (await getJson<TrophyDetail>(`/api/consistency/trophies/${key}`)).achievement;
    return { earned: a.earned, day: a.earnedDay, progress: a.progress, isNew: a.isNew };
  };

  beforeEach(async () => {
    closed.clear();
    const config = loadConfig({ CADENCE_DATA_DIR: path.join(dir, 'data'), CADENCE_MODE: 'dev', LOG_LEVEL: 'silent' });
    app = await buildApp(config, db, { jobRunner: 'inline' });
    await app.ready();
    updateSettings(db, 1, { watch: 'coros' });
    // one run a month ago: the athlete has a history
    const start = Date.parse(`${addDays(today, -30)}T07:00:00Z`) / 1000;
    run(
      db,
      `INSERT INTO workouts (athlete_id, ext_key, name, activity_type, sport, start_ts, end_ts, tz_min, duration_s,
         distance_m, elevation_gain_m, hidden, duplicate_of, derived_version)
       VALUES (1, 'k1', '', 'HKWorkoutActivityTypeRunning', 'run', ?, ?, 0, 3600, 10000, 50, 0, NULL, ?)`,
      [start, start + 3600, DERIVE_VERSION],
    );
  });

  afterEach(async () => {
    await app.close();
  });

  it('shows a Move streak a sync completed on a rest day as the trophy page does, as new', async () => {
    const sync = new CorosSync({
      db,
      jobs: app.jobs,
      dataDir: path.join(dir, 'data'),
      client: { fetch: fakeFetch, sleep: async () => {}, minIntervalMs: 0 },
    });
    await sync.connect(1, 'me@example.com', 'secret', 'eu');
    for (let i = 8; i >= 3; i--) closed.add(addDays(today, -i));
    await syncAndWait(sync);
    expect(await stored('move_streak.7')).toEqual({ earned: false, day: null, progress: 6, isNew: false });

    // the next auto sync, no new activity: the seventh closed Move ring in a row
    closed.add(addDays(today, -2));
    await syncAndWait(sync);
    const day = addDays(today, -2);
    expect(await stored('move_streak.7')).toEqual({ earned: true, day, progress: 7, isNew: true });
    expect(await live('move_streak.7')).toEqual(await stored('move_streak.7'));

    // the rebuilds are no imports: no "What's new" of their own
    const jobs = await getJson<ImportJob[]>('/api/import/jobs');
    expect(jobs.map((j) => ({ kind: j.kind, status: j.status, summary: j.stats.summary ?? null }))).toEqual([
      { kind: 'rederive', status: 'done', summary: null },
      { kind: 'rederive', status: 'done', summary: null },
    ]);
    // the same rings once more: nothing to rebuild
    await syncAndWait(sync);
    expect(await getJson<ImportJob[]>('/api/import/jobs')).toHaveLength(2);
  });

  it('makes up for the rebuild at the next start when the app quit before the sync queued it', async () => {
    const sync = new CorosSync({
      db,
      jobs: app.jobs,
      dataDir: path.join(dir, 'data'),
      client: { fetch: fakeFetch, sleep: async () => {}, minIntervalMs: 0 },
    });
    await sync.connect(1, 'me@example.com', 'secret', 'eu');
    for (let i = 8; i >= 3; i--) closed.add(addDays(today, -i));
    await syncAndWait(sync);
    // the next sync stored the seventh closed Move day, then the app quit before it queued the rebuild
    const day = addDays(today, -2);
    const ring = { calorie: 700_000, calorieStandardRate: 100, motionTime: 2400, motionTimeStandardRate: 100 };
    storeCorosRings(db, 1, [{ happenDay: ymd(day), calendarData: ring }]);
    expect(await stored('move_streak.7')).toMatchObject({ earned: false, progress: 6 });
    // the next start derives what is pending
    const restart = new JobManager(
      db,
      { dbPath: path.join(dir, 'cadence.db'), uploadsDir: path.join(dir, 'data', 'uploads') },
      'inline',
    );
    restart.start();
    for (let i = 0; i < 1000 && restart.busy(1); i++) await new Promise((r) => setTimeout(r, 10));
    await restart.close();
    expect(await stored('move_streak.7')).toEqual({ earned: true, day, progress: 7, isNew: true });
  });
});
