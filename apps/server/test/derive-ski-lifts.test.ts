import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { liftSegments, type WorkoutStatistic, type WorkoutStreams } from '@cadence/shared';
import { migrateAll } from '../src/app';
import { get, openDb, run, type Db } from '../src/db/db';
import { elevationGainLoss } from '../src/derive/metrics';
import { buildStreams, type StreamInput } from '../src/derive/streams';
import { DeriveCache, deriveWorkout } from '../src/derive/workouts';
import { encodeTrack } from '../src/import/track';
import { gunzipJson } from '../src/lib/gzip';
import { skiDay, skiTrack } from './ski-fixture';

const day = skiDay();
const { truth } = day;
const near = (x: number | null | undefined, want: number, rel: number) => {
  expect(x).not.toBeNull();
  expect(Math.abs(x! - want), `${x} vs ${want}`).toBeLessThanOrEqual(want * rel);
};

function input(sport: string): StreamInput {
  return {
    sport,
    startTs: day.startTs,
    endTs: day.endTs,
    track: skiTrack(day),
    hr: null,
    power: null,
    cadence: null,
    steps: null,
    distance: null,
    // recorded with the lift rides, as the Workout app does
    appleDistanceM: truth.runDistanceM + truth.liftDistanceM,
    pauses: [],
  };
}

describe('streams of a ski day', () => {
  it('find the lift rides of alpine skiing: no moving time, the distance stands still', () => {
    const b = buildStreams(input('alpine_ski'))!;
    expect(b.lifts).toHaveLength(truth.lifts);
    const onLift = liftSegments(b.t.length, b.lifts);
    for (let i = 1; i < b.t.length; i++) {
      if (!onLift[i]) continue;
      expect(b.moving[i]).toBe(0);
      expect(b.dist![i]).toBe(b.dist![i - 1]);
    }
    // the runs' distance, not calibrated to the recorded distance with the lifts
    expect(b.distanceScale).toBe(1);
    near(b.dist![b.t.length - 1], truth.runDistanceM, 0.03);
    // height gained on the lifts is no climbing, the descent stays
    const all = elevationGainLoss(b.ele!, 2, 5, b.breaks);
    const runs = elevationGainLoss(b.ele!, 2, 5, b.breaks, b.lifts);
    expect(all.gain).toBeGreaterThan(0.95 * truth.liftGainM);
    expect(runs.gain).toBeLessThan(truth.climbM + 40);
    near(runs.loss, truth.descentM, 0.04);
  });

  it('keep the lift rides in the stored streams', () => {
    const b = buildStreams(input('snowboard'))!;
    const dto: WorkoutStreams = JSON.parse(JSON.stringify((({ lifts }) => ({ lifts }))(b)));
    expect(dto.lifts).toEqual(b.lifts);
    expect(b.lifts).toHaveLength(truth.lifts);
  });

  it('calibrate a track without elevation like any other: no lift ride can be found in it', () => {
    const recorded = 1.1 * (truth.runDistanceM + truth.liftDistanceM);
    const b = buildStreams({ ...input('alpine_ski'), track: { ...skiTrack(day), ele: null }, appleDistanceM: recorded })!;
    expect(b.lifts).toEqual([]);
    expect(b.dist![b.t.length - 1]).toBeCloseTo(recorded, 0);
  });

  it('leave human-powered snow sports alone', () => {
    const b = buildStreams(input('nordic_ski'))!;
    expect(b.lifts).toEqual([]);
    near(b.dist![b.t.length - 1], truth.runDistanceM + truth.liftDistanceM, 0.03);
  });
});

describe('deriving a ski workout', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    migrateAll(db);
  });
  afterEach(() => db.close());

  const stat = (type: string, sum: number): WorkoutStatistic => ({
    type: `HKQuantityTypeIdentifier${type}`,
    sum,
    average: null,
    minimum: null,
    maximum: null,
    unit: 'm',
  });

  /** A workout as the Workout app records it: ascent and distance with the lift rides. */
  function workout(
    sport: string,
    route: boolean,
    meta: Record<string, string>,
    track = skiTrack(day),
    recordedM = truth.runDistanceM + truth.liftDistanceM,
  ): number {
    const id = run(
      db,
      `INSERT INTO workouts (athlete_id, ext_key, activity_type, sport, start_ts, end_ts, duration_s, source_name, stats, meta)
       VALUES (1, ?, ?, ?, ?, ?, ?, 'Apple Watch', ?, ?)`,
      [
        `ski|${sport}|${route}`,
        'HKWorkoutActivityTypeDownhillSkiing',
        sport,
        day.startTs,
        day.endTs,
        day.endTs - day.startTs,
        JSON.stringify([stat('DistanceDownhillSnowSports', recordedM)]),
        JSON.stringify(meta),
      ],
    ).lastInsertRowid;
    if (route)
      run(db, 'INSERT INTO workout_routes (workout_id, file, data) VALUES (?, ?, ?)', [id, 'route.gpx', encodeTrack(track)]);
    deriveWorkout(db, new DeriveCache(db), 1, id);
    return id;
  }

  const row = (id: number) =>
    get<{
      distance_m: number;
      moving_s: number;
      elevation_gain_m: number | null;
      elevation_loss_m: number | null;
      avg_speed: number;
      max_speed: number;
      derived_version: number;
    }>(db, 'SELECT * FROM workouts WHERE id = ?', [id])!;

  const recorded = { HKElevationAscended: `${Math.round(truth.liftGainM + truth.climbM)} m`, HKElevationDescended: '900 m' };

  it('counts no lift ride as climbing, moving time or distance', () => {
    const r = row(workout('alpine_ski', true, recorded));
    expect(r.elevation_gain_m!).toBeLessThan(truth.climbM + 40);
    // the descent of the runs from the track, not the recorded value
    near(r.elevation_loss_m, truth.descentM, 0.04);
    near(r.moving_s, truth.movingS, 0.06);
    near(r.distance_m, truth.runDistanceM, 0.03);
    expect(r.avg_speed).toBeCloseTo(r.distance_m / r.moving_s, 2);
    expect(r.max_speed).toBeLessThan(13);
    const blob = get<{ data: Uint8Array }>(db, 'SELECT data FROM workout_streams WHERE workout_id = 1')!.data;
    const s = gunzipJson<WorkoutStreams>(blob);
    expect(s.lifts).toHaveLength(truth.lifts);
    expect(s.dist![s.dist!.length - 1]).toBeCloseTo(r.distance_m, 0);
    // no km splits that mix runs and lift rides (the runs of the analysis take their place)
    expect(get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM workout_splits WHERE workout_id = 1')!.n).toBe(0);
  });

  it('trusts no recorded ascent of a lift-served sport without a track, but its descent', () => {
    const r = row(workout('snowboard', false, recorded));
    expect(r.elevation_gain_m).toBeNull();
    expect(r.elevation_loss_m).toBe(900);
  });

  it('keeps the recorded distance of a lift-served sport whose route has no elevation (no ride can be found)', () => {
    const recordedM = 1.1 * (truth.runDistanceM + truth.liftDistanceM);
    const r = row(workout('alpine_ski', true, recorded, { ...skiTrack(day), ele: null }, recordedM));
    expect(r.distance_m).toBeCloseTo(recordedM, 0);
    expect(r.elevation_gain_m).toBeNull();
    expect(r.elevation_loss_m).toBe(900);
  });

  it('keeps the recorded ascent of other sports', () => {
    const r = row(workout('nordic_ski', true, recorded));
    expect(r.elevation_gain_m).toBe(Math.round(truth.liftGainM + truth.climbM));
  });
});
