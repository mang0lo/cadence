/**
 * Readiness, sleep and recovery around one workout – the Body card of the activity page (GET /api/health/context;
 * tests: test/health-context.test.ts). Nothing is stored: the readiness model evaluates the two days on read, the
 * nights come with their sleep scores.
 *
 *  - The morning before a workout is the morning of its local day – for a workout in the small hours before that
 *    day's night began (a timed night starting after the workout did), the morning of the day before. The morning
 *    after is the next day. A morning the data does not reach yet (the day after a workout of today) stays empty.
 *  - Each morning brings the readiness of its day, the main night that ended on it and its HRV and resting heart rate
 *    against the personal normal range: mean ± 1 SD of the daily values of the BASELINE_DAYS days before, at least
 *    MIN_BASELINE_DAYS of them, HRV on the ln scale – the readiness model's baseline, applied to the morning's own
 *    value (the model itself compares 7-day means of HRV, which one session hardly moves).
 *  - Recovery: Apple Watch's one-minute heart rate recovery recorded right after the workout, against the mean of
 *    those of the RECOVERY_DAYS days before.
 *  - One line of interpretation (`contextNotes`): the readiness band the workout started on, then whether the next
 *    morning's HRV and resting heart rate left their normal range.
 */
import {
  HK,
  dayNumber,
  mean,
  stdev,
  type HealthContext,
  type HealthContextMorning,
  type HealthContextNote,
  type HealthContextRecovery,
  type HealthContextValue,
  type ReadinessRange,
  type SleepNight,
} from '@cadence/shared';
import { heartMetric } from '../../core/sources';
import { all, get, type Db } from '../../db/db';
import { notFound } from '../../lib/http';
import { addDays, localDay } from '../../lib/time';
import { BASELINE_DAYS, MIN_BASELINE_DAYS, createReadinessModel } from './readiness';
import { loadReadinessInput } from './readiness-routes';
import { NIGHT_COLS, scoredNights, type NightRow } from './sleep';
import { dataRange, typeIdByIdentifier } from './util';

/** Smallest SD of the baselines (the readiness model's): HRV on the ln scale (≈ 3 %), resting heart rate in bpm. */
const HRV_SD_FLOOR = 0.03;
const RHR_SD_FLOOR = 1;
/** A night at least this much below the sleep goal is short (seconds). */
const SHORT_NIGHT_S = 3600;
/** Recovery records starting up to RECOVERY_LEAD_S before the workout's end and RECOVERY_LAG_S after it. */
const RECOVERY_LEAD_S = 120;
const RECOVERY_LAG_S = 15 * 60;
/** Plausible one-minute recoveries (bpm). */
const RECOVERY_RANGE = [1, 120] as const;
/** The usual recovery: mean of the RECOVERY_DAYS days before the workout, from RECOVERY_MIN of them. */
const RECOVERY_DAYS = 60;
const RECOVERY_MIN = 3;

const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return r === 0 ? 0 : r; // no "-0"
};

/**
 * The value of day number `dn` against the daily values of the BASELINE_DAYS days before it ('log': compared on the
 * ln scale, the range converted back). Null without a value on the day; range and z are null below MIN_BASELINE_DAYS
 * days of baseline.
 */
export function againstBaseline(
  values: ReadonlyMap<number, number>,
  dn: number,
  scale: 'linear' | 'log',
  sdFloor: number,
): Pick<HealthContextValue, 'value' | 'range' | 'z'> | null {
  const value = values.get(dn);
  if (value === undefined || (scale === 'log' && !(value > 0))) return null;
  const to = (v: number) => (scale === 'log' ? Math.log(v) : v);
  const from = (v: number) => (scale === 'log' ? Math.exp(v) : v);
  const base: number[] = [];
  for (let k = dn - BASELINE_DAYS; k < dn; k++) {
    const v = values.get(k);
    if (v !== undefined && (scale === 'linear' || v > 0)) base.push(to(v));
  }
  if (base.length < MIN_BASELINE_DAYS) return { value, range: null, z: null };
  const m = mean(base)!;
  const sd = Math.max(stdev(base) ?? 0, sdFloor);
  const range: ReadinessRange = { mean: from(m), low: from(m - sd), high: from(m + sd) };
  return { value, range, z: (to(value) - m) / sd };
}

/**
 * A morning value as the API returns it: value and range to 0.1, and the status judged on exactly those numbers – a
 * value the card shows on the edge of its range (57 against 57.0–60.0, e.g. z = −1 on a floored SD) is within it, so
 * no value is ever "below 57–60" while being 57.
 */
export function contextValue(
  metric: string,
  day: string,
  v: Pick<HealthContextValue, 'value' | 'range' | 'z'>,
): HealthContextValue {
  const value = round(v.value, 1);
  const r = v.range;
  const range = r && { mean: round(r.mean, 1), low: round(r.low, 1), high: round(r.high, 1) };
  return {
    metric,
    day,
    value,
    range,
    z: v.z === null ? null : round(v.z, 2),
    status: range === null ? null : value < range.low ? 'low' : value > range.high ? 'high' : 'within',
  };
}

/** The local day of the morning before a workout that started at `startTs` on `day` (see the file comment). */
export function morningBefore(startTs: number, day: string, nightOfDay: { bedTs: number; timed: boolean } | null): string {
  return nightOfDay && nightOfDay.timed && nightOfDay.bedTs > startTs ? addDays(day, -1) : day;
}

const shortNight = (n: SleepNight | null, goalS: number) => n !== null && n.asleepS <= goalS - SHORT_NIGHT_S;

/**
 * The one-line interpretation, before first: the readiness band of the morning before (without a score: a night at
 * least SHORT_NIGHT_S short of the goal), then whether the next morning's HRV fell below and its resting heart rate
 * rose above their normal range – or that they are within it (or better); without them a short night after it.
 */
export function contextNotes(before: HealthContextMorning, after: HealthContextMorning, goalS: number): HealthContextNote[] {
  const notes: HealthContextNote[] = [];
  if (before.readiness) notes.push(`before.${before.readiness.band}`);
  else if (shortNight(before.night, goalS)) notes.push('before.shortNight');
  if (after.pending) return notes;
  const hrv = after.hrv?.status ?? null;
  const rhr = after.restingHr?.status ?? null;
  if (hrv === 'low' && rhr === 'high') notes.push('after.strained');
  else if (hrv === 'low') notes.push('after.hrvLow');
  else if (rhr === 'high') notes.push('after.restingHrHigh');
  else if (hrv !== null && rhr !== null) notes.push('after.baseline');
  else if (hrv !== null) notes.push('after.hrvBaseline');
  else if (rhr !== null) notes.push('after.restingHrBaseline');
  else if (shortNight(after.night, goalS)) notes.push('after.shortNight');
  return notes;
}

/** Apple's one-minute heart rate recovery right after a workout, with the usual one before it. */
function recoveryAfter(db: Db, athleteId: number, startTs: number, endTs: number): HealthContextRecovery | null {
  const typeId = typeIdByIdentifier(db, HK.recovery);
  if (typeId === null) return null;
  const [lo, hi] = RECOVERY_RANGE;
  const r = get<{ start_ts: number; value: number }>(
    db,
    `SELECT start_ts, value FROM records
     WHERE athlete_id = ? AND type_id = ? AND start_ts >= ? AND start_ts <= ? AND value BETWEEN ? AND ?
     ORDER BY ABS(start_ts - ?) LIMIT 1`,
    [athleteId, typeId, endTs - RECOVERY_LEAD_S, endTs + RECOVERY_LAG_S, lo, hi, endTs],
  );
  if (!r) return null;
  const usual = get<{ v: number | null; n: number }>(
    db,
    `SELECT AVG(value) AS v, COUNT(*) AS n FROM records
     WHERE athlete_id = ? AND type_id = ? AND start_ts >= ? AND start_ts < ? AND value BETWEEN ? AND ?`,
    [athleteId, typeId, startTs - RECOVERY_DAYS * 86_400, startTs, lo, hi],
  );
  const n = usual?.n ?? 0;
  return {
    value: round(r.value, 1),
    ts: r.start_ts,
    usual: n >= RECOVERY_MIN && usual?.v != null ? round(usual.v, 1) : null,
    usualCount: n,
  };
}

/** Readiness, sleep and recovery around workout `workoutId` (404 when the athlete has no such workout). */
export function buildHealthContext(db: Db, athleteId: number, workoutId: number): HealthContext {
  const w = get<{ start_ts: number; end_ts: number; tz_min: number }>(
    db,
    'SELECT start_ts, end_ts, tz_min FROM workouts WHERE athlete_id = ? AND id = ?',
    [athleteId, workoutId],
  );
  if (!w) throw notFound('Workout');
  const day = localDay(w.start_ts, w.tz_min);

  // main nights (with sleep) that ended the day before, on the workout's day and the day after
  const rows = all<NightRow>(
    db,
    `SELECT ${NIGHT_COLS} FROM health_sleep_nights
     WHERE athlete_id = ? AND kind = 'night' AND asleep_s > 0 AND day >= ? AND day <= ? ORDER BY day, bed_ts`,
    [athleteId, addDays(day, -1), addDays(day, 1)],
  );
  const rowOf = (d: string) => rows.find((r) => r.day === d) ?? null;
  const own = rowOf(day);
  const beforeDay = morningBefore(w.start_ts, day, own && { bedTs: own.bed_ts, timed: own.timed !== 0 });
  const afterDay = addDays(beforeDay, 1);
  const picked = [rowOf(beforeDay), rowOf(afterDay)].filter((r): r is NightRow => r !== null);
  const nights = new Map(scoredNights(db, athleteId, picked).map((n) => [n.day, n]));

  const input = loadReadinessInput(db, athleteId, beforeDay, afterDay);
  const goalS = input.sleepGoalS!;
  const model = createReadinessModel(input);
  const byDay = (points: { day: string; value: number }[]) => new Map(points.map((p) => [dayNumber(p.day), p.value]));
  const hrv = byDay(input.hrv);
  const rhr = byDay(input.restingHr);
  const hrvMetric = heartMetric(db, athleteId, 'hrv');
  const rhrMetric = heartMetric(db, athleteId, 'restingHr');
  const valueOf = (
    metric: string,
    values: Map<number, number>,
    d: string,
    scale: 'linear' | 'log',
    floor: number,
  ): HealthContextValue | null => {
    const v = againstBaseline(values, dayNumber(d), scale, floor);
    return v && contextValue(metric, d, v);
  };

  const { asOf } = dataRange(db, athleteId);
  const morning = (d: string): HealthContextMorning => {
    if (asOf === null || asOf < d) return { day: d, pending: true, readiness: null, night: null, hrv: null, restingHr: null };
    const r = model.day(d);
    return {
      day: d,
      pending: false,
      readiness: r.score === null || !r.band ? null : { score: r.score, band: r.band },
      night: nights.get(d) ?? null,
      hrv: valueOf(hrvMetric, hrv, d, 'log', HRV_SD_FLOOR),
      restingHr: valueOf(rhrMetric, rhr, d, 'linear', RHR_SD_FLOOR),
    };
  };
  const before = morning(beforeDay);
  const after = morning(afterDay);
  return {
    workoutId,
    before,
    after,
    recovery: recoveryAfter(db, athleteId, w.start_ts, w.end_ts),
    sleepGoalS: goalS,
    notes: contextNotes(before, after, goalS),
    available: [before, after].some((m) => m.night !== null || m.readiness !== null),
  };
}
