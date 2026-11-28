import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HealthContext, HealthContextMorning, HealthContextValue, ReadinessResponse, SleepNight } from '@cadence/shared';
import { get, run } from '../src/db/db';
import { addDays } from '../src/lib/time';
import { againstBaseline, contextNotes, contextValue, morningBefore } from '../src/features/health/context';
import { createHealthFixture, ts, type HealthFixture } from './health-fixture';

// ---------------------------------------------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------------------------------------------

/** Daily values by day number: `n` days before day 100 (days 100 − n … 99) plus day 100 itself. */
function series(n: number, f: (i: number) => number, today?: number): Map<number, number> {
  const m = new Map<number, number>();
  for (let i = 0; i < n; i++) m.set(100 - n + i, f(i));
  if (today !== undefined) m.set(100, today);
  return m;
}

describe('a morning value against its baseline', () => {
  it('compares the day with the mean ± SD of the 60 days before it', () => {
    // 50 ± 2 alternating: mean 50, sample SD ≈ 2.02
    const v = againstBaseline(series(60, (i) => (i % 2 ? 52 : 48), 56), 100, 'linear', 1)!;
    expect(v.value).toBe(56);
    expect(v.range!.mean).toBeCloseTo(50, 9);
    expect(v.range!.high - v.range!.mean).toBeCloseTo(2.017, 3);
    expect(v.z).toBeCloseTo(6 / 2.017, 2);
  });

  it('uses only the 60 days before the day, never the day itself or later ones', () => {
    const m = series(80, (i) => (i < 20 ? 90 : i % 2 ? 52 : 48), 50);
    m.set(101, 200);
    const v = againstBaseline(m, 100, 'linear', 1)!;
    expect(v.range!.mean).toBeCloseTo(50, 9);
    expect(v.z).toBeCloseTo(0, 9);
  });

  it('compares HRV on the log scale: the range is the geometric mean × / ÷ the spread', () => {
    const v = againstBaseline(series(30, (i) => (i % 2 ? 60 : 40), 49), 100, 'log', 0.03)!;
    const lnMean = (Math.log(60) + Math.log(40)) / 2;
    expect(v.range!.mean).toBeCloseTo(Math.exp(lnMean), 6); // ≈ 49.0
    expect(v.range!.low * v.range!.high).toBeCloseTo(v.range!.mean ** 2, 6);
    expect(v.z).toBeCloseTo(0, 1);
  });

  it('floors the spread of a very steady baseline and needs 14 days of it', () => {
    const steady = againstBaseline(series(20, () => 50, 51), 100, 'linear', 1)!;
    expect(steady.range).toEqual({ mean: 50, low: 49, high: 51 });
    expect(steady.z).toBe(1);
    const short = againstBaseline(series(13, () => 50, 51), 100, 'linear', 1)!;
    expect(short).toEqual({ value: 51, range: null, z: null });
    expect(againstBaseline(series(30, () => 50), 100, 'linear', 1)).toBeNull();
  });
});

describe('a morning value as the API returns it', () => {
  const RHR_ID = 'HKQuantityTypeIdentifierRestingHeartRate';
  const as = (value: number, low: number, high: number, z: number) =>
    contextValue(RHR_ID, '2026-06-21', { value, range: { mean: 58.52, low, high }, z });

  it('rounds value and range to 0.1 and judges the status on those numbers', () => {
    expect(as(56, 57.04, 60.26, -1.6)).toEqual({
      metric: RHR_ID,
      day: '2026-06-21',
      value: 56,
      range: { mean: 58.5, low: 57, high: 60.3 },
      z: -1.6,
      status: 'low',
    });
    expect(as(61, 57, 60, 1.67).status).toBe('high');
    expect(as(58.4, 57, 60, -0.2).status).toBe('within');
  });

  it('keeps a value on the edge of its range within it, also where z reaches ±1 before rounding', () => {
    // a floored SD: 57 against 58 ± 1 is z = −1 exactly – the card would read "57 bpm · below 57–60"
    expect(as(57, 57, 59, -1).status).toBe('within');
    expect(as(59, 57, 59, 1).status).toBe('within');
    // below the range by less than the rounding: 57.02 against 57.04 is 57.0 against 57.0
    expect(as(57.02, 57.04, 60, -1.01)).toMatchObject({ value: 57, range: { low: 57 }, status: 'within' });
    expect(as(56.94, 57.04, 60, -1.06)).toMatchObject({ value: 56.9, range: { low: 57 }, status: 'low' });
  });

  it('has no status without a range', () => {
    expect(contextValue(RHR_ID, '2026-06-21', { value: 51.04, range: null, z: null })).toMatchObject({
      value: 51,
      range: null,
      z: null,
      status: null,
    });
  });
});

describe('the morning before a workout', () => {
  const day = '2026-06-25';
  const at = (hhmm: string) => ts(`${day}T${hhmm}:00+01:00`);
  it('is the morning of the workout day – the day before for a workout in the small hours before that night', () => {
    const night = { bedTs: at('01:45'), timed: true };
    expect(morningBefore(at('18:00'), day, night)).toBe(day);
    expect(morningBefore(at('00:30'), day, night)).toBe('2026-06-24');
    // nights without times (COROS) and days without a night: the workout day
    expect(morningBefore(at('00:30'), day, { ...night, timed: false })).toBe(day);
    expect(morningBefore(at('00:30'), day, null)).toBe(day);
  });
});

const H = 3600;

function morning(over: Partial<HealthContextMorning> = {}): HealthContextMorning {
  return { day: '2026-06-20', pending: false, readiness: null, night: null, hrv: null, restingHr: null, ...over };
}
const value = (status: HealthContextValue['status']): HealthContextValue => ({
  metric: 'm',
  day: '2026-06-21',
  value: 1,
  range: null,
  z: null,
  status,
});
const night = (asleepS: number) => ({ asleepS }) as SleepNight;

describe('the one-line interpretation', () => {
  it('starts with the readiness band the workout started on', () => {
    for (const band of ['ready', 'normal', 'easy', 'recover'] as const) {
      const before = morning({ readiness: { score: 50, band }, night: night(4 * H) });
      expect(contextNotes(before, morning({ pending: true }), 8 * H)).toEqual([`before.${band}`]);
    }
  });

  it('names a short night before the workout when there is no readiness score', () => {
    expect(contextNotes(morning({ night: night(6.9 * H) }), morning(), 8 * H)).toEqual(['before.shortNight']);
    expect(contextNotes(morning({ night: night(7.1 * H) }), morning(), 8 * H)).toEqual([]);
  });

  it('then judges the next morning by its HRV and resting heart rate', () => {
    type S = HealthContextValue['status'] | undefined;
    const after = (hrv: S, rhr: S, extra: Partial<HealthContextMorning> = {}) =>
      contextNotes(
        morning(),
        morning({ hrv: hrv === undefined ? null : value(hrv), restingHr: rhr === undefined ? null : value(rhr), ...extra }),
        8 * H,
      );
    expect(after('low', 'high')).toEqual(['after.strained']);
    expect(after('low', 'within')).toEqual(['after.hrvLow']);
    expect(after('within', 'high')).toEqual(['after.restingHrHigh']);
    // within (or better than) the normal range
    expect(after('within', 'low')).toEqual(['after.baseline']);
    expect(after('high', undefined)).toEqual(['after.hrvBaseline']);
    expect(after(undefined, 'within')).toEqual(['after.restingHrBaseline']);
    // a value without a baseline says nothing; without values a short night does
    expect(after(null, undefined, { night: night(5 * H) })).toEqual(['after.shortNight']);
    expect(after(undefined, undefined, { night: night(7.5 * H) })).toEqual([]);
    expect(after('low', 'high', { pending: true })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// GET /api/health/context
// ---------------------------------------------------------------------------------------------------------------

const HRV = 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN';
const RHR = 'HKQuantityTypeIdentifierRestingHeartRate';
const RECOVERY = 'HKQuantityTypeIdentifierHeartRateRecoveryOneMinute';
const LAST = '2026-06-30';
/** A hard run in the evening, then a short night and a strained next morning. */
const HARD = '2026-06-20';
/** A run in the small hours of this day, before its night began at 01:45. */
const EARLY = '2026-06-25';

function rng(seed: number) {
  let s = seed >>> 0;
  const uniform = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return () => Math.sqrt(-2 * Math.log(Math.max(uniform(), 1e-12))) * Math.cos(2 * Math.PI * uniform());
}

const iso = (day: string, hhmm: string) => `${day}T${hhmm}:00+01:00`;

function addWorkout(f: HealthFixture, start: string, end: string, athleteId = 1): number {
  run(
    f.db,
    `INSERT INTO workouts (athlete_id, ext_key, activity_type, sport, start_ts, end_ts, tz_min, duration_s)
     VALUES (?, ?, 'HKWorkoutActivityTypeRunning', 'run', ?, ?, 60, ?)`,
    [athleteId, `run|${start}|${athleteId}`, ts(start), ts(end), ts(end) - ts(start)],
  );
  return get<{ id: number }>(f.db, 'SELECT MAX(id) AS id FROM workouts')!.id;
}

function addNight(f: HealthFixture, day: string, bed: string, wake: string, asleepS: number): void {
  run(
    f.db,
    `INSERT INTO health_sleep_nights (athlete_id, day, kind, bed_ts, wake_ts, tz_bed_min, tz_wake_min, onset_ts, final_ts,
       in_bed_s, asleep_s, core_s, awake_s, awakenings, efficiency, staged)
     VALUES (1, ?, 'night', ?, ?, 60, 60, ?, ?, ?, ?, ?, 600, 1, ?, 1)`,
    [day, ts(bed), ts(wake), ts(bed) + 600, ts(wake), ts(wake) - ts(bed), asleepS, asleepS, asleepS / (ts(wake) - ts(bed))],
  );
}

let fx: HealthFixture;
let empty: HealthFixture;
const W = { hard: 0, early: 0, today: 0, old: 0, other: 0, none: 0 };

beforeAll(async () => {
  fx = await createHealthFixture();
  empty = await createHealthFixture();
  fx.T.hrv = fx.addType(1, HRV, 'quantity', 'ms', 'avg');
  fx.T.rhr = fx.addType(2, RHR, 'quantity', 'count/min', 'avg');
  fx.T.recovery = fx.addType(3, RECOVERY, 'quantity', 'count/min', 'avg');
  const z = rng(7);
  const next = addDays(HARD, 1);
  for (let i = 79; i >= 0; i--) {
    const day = addDays(LAST, -i);
    const hrv = day === next ? 30 : 50 * Math.exp(0.1 * z());
    const rhr = day === next ? 60 : Math.round(52 + 1.5 * z());
    fx.daily(HRV, day, hrv);
    fx.daily(RHR, day, rhr);
    fx.rec(fx.T.hrv, iso(day, '03:00'), iso(day, '03:01'), { value: hrv });
    fx.rec(fx.T.rhr, iso(day, '08:00'), iso(day, '08:00'), { value: rhr });
    if (day === EARLY) addNight(fx, day, iso(day, '01:45'), iso(day, '08:30'), 6 * 3600);
    else if (day === next) addNight(fx, day, iso(HARD, '23:30'), iso(day, '05:30'), 5.5 * 3600);
    else addNight(fx, day, iso(addDays(day, -1), '23:00'), iso(day, '06:30'), Math.round(25_200 + 900 * z()));
    // a run every second day, a hard one on HARD
    if (i % 2 === 0 || day === HARD) {
      run(
        fx.db,
        `INSERT INTO daily_activity (athlete_id, day, sport, count, duration_s, moving_s, distance_m, elevation_m, energy_kcal, effort)
         VALUES (1, ?, 'run', 1, 3600, 3500, 10000, 50, 700, ?)`,
        [day, day === HARD ? 220 : 70],
      );
    }
  }
  // cardio recoveries: four in May, one right after the hard run, one too late to belong to it
  [20, 22, 24, 26].forEach((v, i) => fx.rec(fx.T.recovery, iso(`2026-05-0${i + 1}`, '19:00'), iso(`2026-05-0${i + 1}`, '19:02'), { value: v }));
  fx.rec(fx.T.recovery, `${HARD}T19:30:20+01:00`, `${HARD}T19:32:20+01:00`, { value: 31 });
  fx.rec(fx.T.recovery, iso(HARD, '19:50'), iso(HARD, '19:52'), { value: 99 });
  fx.refreshStats();

  W.hard = addWorkout(fx, iso(HARD, '18:00'), iso(HARD, '19:30'));
  W.early = addWorkout(fx, iso(EARLY, '00:30'), iso(EARLY, '01:15'));
  W.today = addWorkout(fx, iso(LAST, '17:00'), iso(LAST, '18:00'));
  W.old = addWorkout(fx, iso('2025-01-10', '10:00'), iso('2025-01-10', '11:00'));
  run(fx.db, "INSERT INTO athletes (id, name) VALUES (2, 'Other')");
  W.other = addWorkout(fx, iso(HARD, '08:00'), iso(HARD, '09:00'), 2);
  W.none = addWorkout(empty, iso(HARD, '18:00'), iso(HARD, '19:00'));
}, 60_000);

afterAll(async () => {
  await fx?.close();
  await empty?.close();
});

const context = (f: HealthFixture, id: number) => f.getJson<HealthContext>(`/api/health/context?workoutId=${id}`);

describe('GET /api/health/context', () => {
  it('shows the morning before an evening run and the morning after it', async () => {
    const c = await context(fx, W.hard);
    expect(c.workoutId).toBe(W.hard);
    expect(c.available).toBe(true);
    expect(c.sleepGoalS).toBe(8 * 3600);
    expect(c.before).toMatchObject({ day: HARD, pending: false });
    expect(c.after).toMatchObject({ day: addDays(HARD, 1), pending: false });

    // readiness: the readiness page's score of the same days
    for (const m of [c.before, c.after]) {
      const r = (await fx.getJson<ReadinessResponse>(`/api/health/readiness?day=${m.day}&days=0`)).current!;
      expect(r.score).not.toBeNull();
      expect(m.readiness).toEqual({ score: r.score, band: r.band });
    }

    // the nights that ended those mornings, with their sleep scores
    expect(c.before.night).toMatchObject({ day: HARD, kind: 'night' });
    expect(c.before.night!.score!.score).toBeGreaterThan(0);
    expect(c.after.night).toMatchObject({ day: addDays(HARD, 1), asleepS: 5.5 * 3600, bedTs: ts(iso(HARD, '23:30')) });
    expect(c.after.night!.score!.duration.goalS).toBe(8 * 3600);

    // the next morning: HRV well below and resting heart rate well above the normal range
    expect(c.after.hrv).toMatchObject({ metric: HRV, day: addDays(HARD, 1), value: 30, status: 'low' });
    expect(c.after.hrv!.z!).toBeLessThan(-3);
    expect(c.after.hrv!.range!.mean).toBeGreaterThan(45);
    expect(c.after.restingHr).toMatchObject({ metric: RHR, day: addDays(HARD, 1), value: 60, status: 'high' });
    expect(c.after.restingHr!.z!).toBeGreaterThan(3);
    expect(c.before.hrv).toMatchObject({ day: HARD, status: 'within' });
    expect(Math.abs(c.before.restingHr!.z!)).toBeLessThan(3);
    expect(c.notes).toEqual([`before.${c.before.readiness!.band}`, 'after.strained']);

    // Apple's cardio recovery right after the run, against the four of May
    expect(c.recovery).toEqual({ value: 31, ts: ts(`${HARD}T19:30:20+01:00`), usual: 23, usualCount: 4 });
  });

  it('takes the morning of the day before for a run in the small hours before that night', async () => {
    const c = await context(fx, W.early);
    expect(c.before.day).toBe(addDays(EARLY, -1));
    expect(c.before.night!.day).toBe(addDays(EARLY, -1));
    expect(c.after.day).toBe(EARLY);
    expect(c.after.night).toMatchObject({ day: EARLY, bedTs: ts(iso(EARLY, '01:45')) });
    expect(c.recovery).toBeNull();
  });

  it('leaves the morning after empty while the data does not reach it', async () => {
    const c = await context(fx, W.today);
    expect(c.before).toMatchObject({ day: LAST, pending: false });
    expect(c.before.night!.day).toBe(LAST);
    expect(c.after).toEqual({ day: addDays(LAST, 1), pending: true, readiness: null, night: null, hrv: null, restingHr: null });
    expect(c.notes).toHaveLength(1);
    expect(c.available).toBe(true);
  });

  it('is not available without a night or a readiness score around the workout', async () => {
    const old = await context(fx, W.old);
    expect(old).toMatchObject({ available: false, notes: [], recovery: null });
    expect(old.before).toMatchObject({ day: '2025-01-10', pending: false, readiness: null, night: null, hrv: null });
    const none = await context(empty, W.none);
    expect(none).toMatchObject({ available: false, notes: [] });
    expect(none.before.pending).toBe(true);
    expect(none.after.pending).toBe(true);
  });

  it('answers 404 for workouts of other athletes and unknown ids, 400 for invalid queries', async () => {
    for (const id of [W.other, 99_999]) {
      const res = await fx.app.inject({ url: `/api/health/context?workoutId=${id}` });
      expect(res.statusCode, String(id)).toBe(404);
    }
    for (const q of ['', '?workoutId=', '?workoutId=abc', '?workoutId=0', '?workoutId=1.5']) {
      const res = await fx.app.inject({ url: `/api/health/context${q}` });
      expect(res.statusCode, q).toBe(400);
    }
  });
});
