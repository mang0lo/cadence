import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ImportHighlight } from '@cadence/shared';
import { migrateAll } from '../src/app';
import { getSetting, setSetting } from '../src/core/settings';
import { all, get, openDb, run, type Db } from '../src/db/db';
import { CancelledError, DERIVE_VERSION } from '../src/derive/context';
import { runDerive } from '../src/derive/run';
import { ACHIEVEMENTS_VERSION } from '../src/features/consistency/achievements';
import { weekStartOfAthlete } from '../src/features/consistency/data';
import { periodReview } from '../src/features/consistency/review';
import { yearReview } from '../src/features/consistency/year';
import {
  readAchievements,
  recomputeAchievements,
  trophiesResponse,
  trophyDetail,
} from '../src/features/consistency/trophies';
import { executeJob, type JobHooks } from '../src/import/run-job';
import { nowSec } from '../src/lib/time';
import { skiDay, writeSkiExport, type SkiDay } from './ski-fixture';

/**
 * The first start after an update that changed the derivation (DERIVE_VERSION) and the trophy rules: the server
 * re-derives every workout in the background (the 'upgrade' rederive), and a trophy view opened meanwhile (Trophies, a
 * review, the dashboard's ReviewWidget on the 1st of a month) recomputes the trophies from values that are about to
 * change. That computation must not decide what counts as new afterwards, and every view must agree with the trophy
 * page while the derive runs.
 *
 * The data of the old version: six ski days recorded by an app whose distance leaves out the lifts and lies below
 * the GPS distance of the runs (alpine 100 km is reached only with the re-derived distance), with the Workout app's
 * ascent (lift rides included: elevation trophies that the re-derived values no longer reach).
 */
const META_KEY = 'consistency.achievementsMeta';
const TODAY = '2026-03-02';
const ALPINE_100K = 'sport_distance.alpine_ski.100000';
const DAYS = Array.from({ length: 6 }, (_, i) =>
  skiDay({ startTs: Date.UTC(2026, 1, 14 + i, 8, 0, 0) / 1000, seed: 42 + i }),
);

let dir: string;
let base: string;
let cases = 0;
let jobs = 0;

/** The days as one Apple Health export folder (the workouts and heart rate of every day, their routes). */
function writeSkiDays(into: string, days: SkiDay[]): string {
  const root = path.join(into, 'apple_health_export');
  fs.mkdirSync(path.join(root, 'workout-routes'), { recursive: true });
  const parts = days.map((d, i) => {
    const one = writeSkiExport(path.join(into, `day${i}`), d);
    for (const f of fs.readdirSync(path.join(one, 'workout-routes')))
      fs.copyFileSync(path.join(one, 'workout-routes', f), path.join(root, 'workout-routes', f));
    return fs.readFileSync(path.join(one, 'export.xml'), 'utf8');
  });
  const last = parts[parts.length - 1]!;
  const head = last.slice(0, last.indexOf('<Record'));
  const body = parts.map((x) => x.slice(x.indexOf('<Record'), x.indexOf('</HealthData>'))).join('');
  fs.writeFileSync(path.join(root, 'export.xml'), `${head}${body}</HealthData>\n`);
  return root;
}

/** One 5.2 km run on 1 March 2026 as an Apple Health export folder. */
function writeRun(into: string): string {
  const root = path.join(into, 'apple_health_export');
  fs.mkdirSync(root, { recursive: true });
  const src = 'sourceName="Apple Watch" sourceVersion="26.2"';
  fs.writeFileSync(
    path.join(root, 'export.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="de_AT">
 <ExportDate value="2026-03-01 12:00:00 +0100"/>
 <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30" durationUnit="min" ${src} creationDate="2026-03-01 08:30:09 +0100" startDate="2026-03-01 08:00:00 +0100" endDate="2026-03-01 08:30:00 +0100">
  <MetadataEntry key="HKTimeZone" value="Europe/Vienna"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" startDate="2026-03-01 08:00:00 +0100" endDate="2026-03-01 08:30:00 +0100" sum="5.2" unit="km"/>
 </Workout>
</HealthData>
`,
  );
  return root;
}

const hooks = (cancel: () => boolean = () => false): JobHooks => ({
  progress: () => {},
  log: () => {},
  checkCancelled: () => {
    if (cancel()) throw new CancelledError();
  },
});

/** An import job the way the worker runs it; the trophies of its What's new as key@earnedDay. */
async function importFolder(db: Db, folder: string): Promise<string[]> {
  const stats = await executeJob(
    db,
    { id: `import-${++jobs}`, kind: 'import', athleteId: 1, sourcePath: folder, options: { origin: 'local' } },
    hooks(),
  );
  return (stats.summary?.highlights ?? [])
    .filter((h: ImportHighlight) => h.kind === 'trophy')
    .map((h) => `${String(h.data.key)}@${String(h.data.earnedDay)}`);
}

/** The rederive JobManager.start queues after an update (origin 'upgrade': everything, claimed until it finished). */
const upgrade = (db: Db, cancel?: () => boolean) =>
  executeJob(
    db,
    {
      id: `upgrade-${++jobs}`,
      kind: 'rederive',
      athleteId: 1,
      sourcePath: null,
      options: { origin: 'upgrade', workoutIds: 'all', sinceDay: null },
    },
    hooks(cancel),
  );

const outdated = (db: Db) =>
  get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM workouts WHERE athlete_id = 1 AND derived_version < ?', [
    DERIVE_VERSION,
  ])!.n;
const newKeys = (db: Db) =>
  readAchievements(db, 1)
    .filter((a) => a.isNew)
    .map((a) => `${a.key}@${a.earnedDay}`);
const alpine100k = (db: Db) => readAchievements(db, 1).find((a) => a.key === ALPINE_100K)!;

/** A copy of the database the old version left behind. */
function oldState(): Db {
  const file = path.join(dir, `case${++cases}.db`);
  fs.copyFileSync(base, file);
  return openDb(file);
}

/** The derive stopped right before its trophy step (core steps, analysis, caches, connect done). */
async function deriveUpToTrophies(db: Db): Promise<void> {
  let atTrophies = false;
  await expect(
    runDerive({
      db,
      athleteId: 1,
      workoutIds: 'all',
      sinceDay: null,
      onProgress: (_f, step) => {
        if (step.id === 'consistency.achievements') atTrophies = true;
      },
      checkCancelled: () => {
        if (atTrophies) throw new CancelledError();
      },
    }),
  ).rejects.toBeInstanceOf(CancelledError);
}

/** Every trophy as the Trophies page shows it and as its own page (GET /api/consistency/trophies/:key) does. */
function views(db: Db) {
  const page = trophiesResponse(db, 1, TODAY).achievements;
  const show = (a: { earned: boolean; earnedDay: string | null }) =>
    a.earned ? `earned ${a.earnedDay}` : 'not earned';
  return page.map((a) => ({
    key: a.key,
    trophies: show(a),
    trophy: show(trophyDetail(db, 1, a.key, { limit: 1, offset: 0 })!.achievement),
  }));
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-trophies-upgrade-'));
  const db = openDb(path.join(dir, 'build.db'));
  migrateAll(db);
  await importFolder(db, writeSkiDays(path.join(dir, 'ski'), DAYS));
  const ski = all<{ id: number; start_ts: number; distance_m: number }>(
    db,
    "SELECT id, start_ts, distance_m FROM workouts WHERE sport = 'alpine_ski' ORDER BY start_ts",
  );
  expect(ski.length).toBe(DAYS.length);
  // derived now: the GPS distance of the runs reaches 100 km; the old version stored a recorded distance below it
  const gps = ski.reduce((s, w) => s + w.distance_m, 0);
  expect(gps).toBeGreaterThanOrEqual(100_000);
  ski.forEach((w, i) =>
    run(db, 'UPDATE workouts SET distance_m = ?, elevation_gain_m = ?, derived_version = ? WHERE id = ?', [
      Math.round(w.distance_m * 0.84),
      Math.round(DAYS[i]!.truth.liftGainM + DAYS[i]!.truth.climbM),
      DERIVE_VERSION - 1,
      w.id,
    ]),
  );
  expect(ski.reduce((s, w) => s + Math.round(w.distance_m * 0.84), 0)).toBeLessThan(100_000);
  // its trophies, stored by its rules
  recomputeAchievements(db, 1, nowSec() - 30 * 86_400, { initial: true });
  setSetting(db, 1, META_KEY, {
    version: ACHIEVEMENTS_VERSION - 1,
    computedAt: nowSec() - 30 * 86_400,
    weekStart: weekStartOfAthlete(db, 1),
  });
  expect(alpine100k(db).earned).toBe(false);
  base = path.join(dir, 'old.db');
  db.exec(`VACUUM INTO '${base}'`);
  db.close();
}, 300_000);

afterAll(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

describe('trophies after an update that re-derives every workout', () => {
  it('flags nothing as new, also when a trophy view was opened while the upgrade derive ran', async () => {
    const plain = oldState();
    await upgrade(plain);
    expect(alpine100k(plain)).toMatchObject({ earned: true, earnedDay: '2026-02-19' });
    expect(newKeys(plain)).toEqual([]);
    plain.close();

    const viewed = oldState();
    trophiesResponse(viewed, 1, TODAY);
    periodReview(viewed, 1, 'month', '2026-02', TODAY);
    await upgrade(viewed);
    expect(alpine100k(viewed)).toMatchObject({ earned: true, earnedDay: '2026-02-19' });
    expect(newKeys(viewed)).toEqual([]);
    expect(getSetting<{ provisional?: boolean } | null>(viewed, 1, META_KEY, null)).not.toHaveProperty('provisional');
    viewed.close();
  }, 120_000);

  it('flags nothing as new when only the derivation changed (same trophy rules)', async () => {
    for (const view of [false, true]) {
      const db = oldState();
      recomputeAchievements(db, 1, nowSec() - 30 * 86_400, { initial: true });
      // the stored trophies follow today's rules, from the values of the older derivation
      setSetting(db, 1, META_KEY, {
        ...getSetting<object>(db, 1, META_KEY, {}),
        derive: DERIVE_VERSION - 1,
      });
      expect(alpine100k(db).earned).toBe(false);
      if (view) trophiesResponse(db, 1, TODAY);
      await upgrade(db);
      expect(alpine100k(db), `view: ${view}`).toMatchObject({ earned: true, isNew: false });
      expect(newKeys(db), `view: ${view}`).toEqual([]);
      db.close();
    }
  }, 120_000);

  it("announces no old trophy in the What's new of an import that follows a cancelled upgrade derive", async () => {
    const control = oldState();
    await upgrade(control);
    const after = await importFolder(control, writeRun(path.join(dir, 'run-control')));
    // the run's own trophy is news
    expect(after).toContain('longest.run.5000@2026-03-01');
    control.close();

    // cancelled before it re-derived a workout, or right after it re-derived all of them (and trophies opened again)
    const stops: [string, (db: Db) => () => boolean, boolean][] = [
      ['before', () => () => true, false],
      ['after core.workouts', (db) => () => outdated(db) === 0, false],
      ['after core.workouts, opened again', (db) => () => outdated(db) === 0, true],
    ];
    for (const [when, stop, reopen] of stops) {
      const db = oldState();
      trophiesResponse(db, 1, TODAY);
      await expect(upgrade(db, stop(db))).rejects.toBeInstanceOf(CancelledError);
      if (reopen) trophiesResponse(db, 1, TODAY);
      const news = await importFolder(db, writeRun(path.join(dir, `run-${cases}`)));
      expect(news.filter((k) => !k.endsWith('@2026-03-01')), `cancelled ${when}`).toEqual([]);
      expect(newKeys(db).filter((k) => !k.endsWith('@2026-03-01')), `cancelled ${when}`).toEqual([]);
      expect(alpine100k(db), `cancelled ${when}`).toMatchObject({ earned: true, isNew: false });
      // trophies opened from the re-derived values: what the import itself earned is news again
      if (reopen) expect(news).toContain('longest.run.5000@2026-03-01');
      db.close();
    }
  }, 120_000);

  it('shows every trophy the same on every view and on its own page while the upgrade derive runs', async () => {
    const db = oldState();
    trophiesResponse(db, 1, TODAY);
    await deriveUpToTrophies(db);
    expect(outdated(db)).toBe(0);
    const rows = views(db);
    expect(rows.find((r) => r.key === ALPINE_100K)).toMatchObject({ trophy: 'earned 2026-02-19' });
    expect(rows.filter((r) => r.trophies !== r.trophy)).toEqual([]);
    // the month in review lists only trophies its activities earned
    const review = periodReview(db, 1, 'month', '2026-02', TODAY).trophies;
    const live = review.map((a) => ({
      key: a.key,
      day: trophyDetail(db, 1, a.key, { limit: 1, offset: 0 })!.achievement.earnedDay,
    }));
    expect(live.filter((a) => a.day !== review.find((r) => r.key === a.key)!.earnedDay)).toEqual([]);
    db.close();
  }, 120_000);

  it('says provisional on every trophy view while workouts of the older derivation are left, and not after', async () => {
    const db = oldState();
    // the Trophies page, a trophy's page, the month and the year in review (the web loads them again on every visit)
    const flags = () =>
      [
        trophiesResponse(db, 1, TODAY),
        trophyDetail(db, 1, ALPINE_100K, { limit: 1, offset: 0 })!,
        periodReview(db, 1, 'month', '2026-02', TODAY),
        yearReview(db, 1, 2026, TODAY),
      ].map((r) => ('provisional' in r ? r.provisional : 'absent'));
    expect(flags()).toEqual([true, true, true, true]);
    await deriveUpToTrophies(db);
    expect(outdated(db)).toBe(0);
    expect(flags()).toEqual(['absent', 'absent', 'absent', 'absent']);
    // an import's workouts, not derived yet, change the stored trophies only in its trophy step: nothing provisional
    run(db, 'UPDATE workouts SET derived_version = 0 WHERE id = (SELECT MIN(id) FROM workouts WHERE athlete_id = 1)');
    expect(flags()).toEqual(['absent', 'absent', 'absent', 'absent']);
    // also when a read computes the trophies again meanwhile (a first import, "Delete all data", other rules or week
    // start): the import's workouts wait for its own derive, not for the upgrade
    run(db, 'DELETE FROM settings WHERE athlete_id = 1 AND key = ?', [META_KEY]);
    expect(flags()).toEqual(['absent', 'absent', 'absent', 'absent']);
    db.close();
  }, 120_000);

  it('recomputes on every read only while workouts of the older derivation are left', async () => {
    const db = oldState();
    const recomputed = () => {
      run(db, 'UPDATE consistency_achievements SET updated_at = 0 WHERE athlete_id = 1');
      trophiesResponse(db, 1, TODAY);
      return get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM consistency_achievements WHERE updated_at > 0')!.n > 0;
    };
    expect(recomputed()).toBe(true);
    expect(recomputed()).toBe(true);
    // re-derived: the next read stores them for good
    await deriveUpToTrophies(db);
    expect(recomputed()).toBe(true);
    expect(recomputed()).toBe(false);
    await upgrade(db);
    expect(recomputed()).toBe(false);
    expect(newKeys(db)).toEqual([]);
    db.close();
  }, 120_000);
});
