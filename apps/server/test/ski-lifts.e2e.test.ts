import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ActivitiesSummary,
  ActivityAnalysis,
  ActivityListPage,
  ImportJob,
  MapsSegmentDetail,
  MapsSegmentSource,
  Page,
  PeriodReview,
  ProgressRecordsResponse,
  ProgressVolumeResponse,
  WorkoutDetail,
  WorkoutStreams,
  WorkoutSummary,
  YearReview,
} from '@cadence/shared';
import { buildApp, migrateAll } from '../src/app';
import { loadConfig } from '../src/config';
import { all, openDb, type Db } from '../src/db/db';
import { skiDay, writeSkiExport } from './ski-fixture';

/**
 * A ski day recorded with the Workout app (its ascent and distance count the lift rides), imported like any export:
 * the lift rides must be neither climbing, moving time nor distance — on the activity, in its analysis and in every
 * total built from it.
 */
const day = skiDay();
const { truth } = day;
const near = (x: number | null | undefined, want: number, rel: number) => {
  expect(x).not.toBeNull();
  expect(Math.abs(x! - want), `${x} vs ${want}`).toBeLessThanOrEqual(want * rel);
};

describe('a ski day imported from Apple Health', () => {
  let dir: string;
  let db: Db;
  let app: FastifyInstance;
  let id: number;

  const getJson = async <T>(url: string): Promise<T> => {
    const res = await app.inject({ url });
    expect(res.statusCode, `${url}: ${res.body.slice(0, 300)}`).toBe(200);
    return res.json<T>();
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-ski-'));
    const folder = writeSkiExport(dir, day);
    const config = loadConfig({
      CADENCE_DATA_DIR: path.join(dir, 'data'),
      CADENCE_MODE: 'dev',
      CADENCE_ALLOW_LOCAL_IMPORT: '1',
      LOG_LEVEL: 'silent',
    });
    db = openDb(config.dbPath);
    migrateAll(db);
    app = await buildApp(config, db, { jobRunner: 'inline' });
    await app.ready();
    const res = await app.inject({ method: 'POST', url: '/api/import/local', payload: { path: folder } });
    expect(res.statusCode, res.body).toBeLessThan(300);
    const jobId = res.json<ImportJob>().id;
    for (const t0 = Date.now(); ; ) {
      const job = await getJson<ImportJob>(`/api/import/jobs/${jobId}`);
      if (job.status === 'done') break;
      if (job.status === 'failed' || Date.now() - t0 > 60_000) throw new Error(`import ${job.status}: ${job.error}`);
      await new Promise((r) => setTimeout(r, 25));
    }
    const list = await getJson<Page<WorkoutSummary>>('/api/workouts');
    expect(list.total).toBe(1);
    id = list.items[0]!.id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    db?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('counts no lift ride as climbing, moving time or distance', async () => {
    const w = await getJson<WorkoutDetail>(`/api/workouts/${id}`);
    expect(w.sport).toBe('alpine_ski');
    expect(w.elevationGainM!).toBeLessThan(truth.climbM + 40);
    near(w.elevationLossM, truth.descentM, 0.04);
    near(w.movingS, truth.movingS, 0.06);
    near(w.distanceM, truth.runDistanceM, 0.03);
    expect(w.maxSpeed!).toBeLessThan(13);
    const s = await getJson<WorkoutStreams>(`/api/workouts/${id}/streams`);
    expect(s.lifts).toHaveLength(truth.lifts);
    expect(s.dist![s.dist!.length - 1]).toBeCloseTo(w.distanceM!, 0);
  });

  it('shows runs and lifts and no climbs', async () => {
    const a = await getJson<ActivityAnalysis>(`/api/activities/${id}/analysis`);
    expect(a.climbs).toEqual([]);
    expect(a.snow!.runs).toHaveLength(truth.runs);
    expect(a.snow!.lifts).toHaveLength(truth.lifts);
    near(a.snow!.liftAscentM, truth.liftGainM, 0.04);
    near(a.snow!.descentM, truth.descentM, 0.04);
    const page = await getJson<ActivityListPage>('/api/activities/list?sort=elevation');
    near(page.items[0]!.elevationLossM, truth.descentM, 0.04);
    expect(page.totals.elevationM).toBeLessThan(truth.climbM + 40);
  });

  it('adds no lift ride to the climbing of any total', async () => {
    const rows = all<{ elevation_m: number; moving_s: number; distance_m: number }>(
      db,
      'SELECT elevation_m, moving_s, distance_m FROM daily_activity',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.elevation_m).toBeLessThan(truth.climbM + 40);
    near(rows[0]!.moving_s, truth.movingS, 0.06);
    const summary = await getJson<ActivitiesSummary>('/api/activities/summary?today=2026-02-14');
    expect(summary.allTime.elevationM).toBeLessThan(truth.climbM + 40);
    near(summary.allTime.distanceM, truth.runDistanceM, 0.03);
    const volume = await getJson<ProgressVolumeResponse>(
      '/api/progress/volume?bucket=month&fromDay=2026-02-01&toDay=2026-02-28&today=2026-02-28',
    );
    expect(volume.totals.elevationM).toBeLessThan(truth.climbM + 40);
    const year = await getJson<YearReview>('/api/consistency/year/2026?today=2026-12-31');
    expect(year.totals.elevationM).toBeLessThan(truth.climbM + 40);
    expect(year.biggestClimb?.elevationGainM ?? 0).toBeLessThan(truth.climbM + 40);
  });

  it('highlights the ski day with the most descent, not the biggest climb', async () => {
    const r = await getJson<ProgressRecordsResponse>('/api/progress/records?sport=alpine_ski&today=2026-02-28');
    expect(r.highlights.map((h) => h.key)).not.toContain('climb');
    const descent = r.highlights.find((h) => h.key === 'descent');
    expect(descent?.workout.id).toBe(id);
    near(descent?.value, truth.descentM, 0.04);
  });

  it('lets no segment span a lift ride', async () => {
    const s = await getJson<WorkoutStreams>(`/api/workouts/${id}/streams`);
    const src = await getJson<MapsSegmentSource>(`/api/maps/segments/source/${id}`);
    // the editor cuts the route at every lift ride (its distance stands still there) as at a break
    expect(src.breaksM).toEqual(s.lifts!.map(([a]) => Math.round(s.dist![a]! * 10) / 10));
    const [lift1, lift2] = src.breaksM as [number, number];
    const post = (startM: number, endM: number, name: string) =>
      app.inject({ method: 'POST', url: '/api/maps/segments', payload: { workoutId: id, startM, endM, name } });
    expect((await post(0, lift1 + 500, 'Up the gondola')).statusCode).toBe(400);
    // the first run, between the first two lift rides
    const res = await post(lift1 + 50, lift2 - 50, 'First run');
    expect(res.statusCode, res.body).toBe(201);
    const seg = res.json<MapsSegmentDetail>().segment;
    expect(seg.elevationGainM!).toBeLessThan(30);
    expect(seg.elevationLossM!).toBeGreaterThan(300);
  });

  it('lists the ski day with its descent in the week in review', async () => {
    const week = await getJson<PeriodReview>('/api/consistency/review?period=week&key=2026-W07&today=2026-02-20');
    expect(week.totals.elevationM).toBeLessThan(truth.climbM + 40);
    const w = week.days.flatMap((d) => d.workouts).find((x) => x.id === id);
    near(w?.elevationLossM, truth.descentM, 0.04);
    expect(w!.elevationGainM!).toBeLessThan(truth.climbM + 40);
  });
});
