import {
  HK,
  extremeRollingMean,
  longestStreak,
  mean,
  rollingMeanByDay,
  shiftDay,
  type DayValue,
  type HealthBest,
  type HealthBestKey,
  type HealthBestsResponse,
} from '@cadence/shared';
import type { Db } from '../../db/db';
import {
  BEST_WINDOW_DAYS,
  BEST_WINDOW_MIN_VALUES,
  MIN_STREAK_DAYS,
  STEP_STREAK_TARGET,
  WEIGHT_MILESTONE_STEP,
  WEIGHT_START_DAYS,
} from './highlights';
import { dailySeries, loadMeasure, trendAnchors, type MeasureSeries } from './trends';
import { sleepGoal } from './util';

/** The whole history of every measure the bests look at (null = no values at all). */
export interface BestsInput {
  restingHr: MeasureSeries | null;
  hrv: MeasureSeries | null;
  vo2max: MeasureSeries | null;
  steps: MeasureSeries | null;
  sleep: MeasureSeries | null;
  weight: MeasureSeries | null;
  sleepGoalMin: number;
}

const upTo = (s: MeasureSeries | null, toDay: string | undefined): DayValue[] =>
  !s ? [] : toDay === undefined ? s.points : s.points.filter((p) => p.day <= toDay);

/** The largest weight milestone ever reached (see WEIGHT_MILESTONE_STEP); null within ± 5 % of the start. */
export function weightMilestone(metric: string, points: readonly DayValue[]): HealthBest | null {
  if (!points.length) return null;
  const startDay = points[0]!.day;
  const startEnd = shiftDay(startDay, WEIGHT_START_DAYS - 1);
  const startKg = mean(points.filter((p) => p.day <= startEnd).map((p) => p.value))!;
  const means = rollingMeanByDay(points, 7, 1);
  let best: { steps: number; day: string; change: number } | null = null;
  for (let i = 0; i < points.length; i++) {
    const day = points[i]!.day;
    const m = means[i];
    if (day <= startEnd || m === null || m === undefined) continue;
    const frac = (m - startKg) / startKg;
    // toward zero; the epsilon keeps 15 % from becoming 2.999… steps
    const steps = Math.trunc(frac / WEIGHT_MILESTONE_STEP + Math.sign(frac) * 1e-9);
    if (steps !== 0 && (!best || Math.abs(steps) > Math.abs(best.steps))) best = { steps, day, change: m - startKg };
  }
  if (!best) return null;
  return {
    key: 'weightMilestone',
    metric,
    value: (best.steps * Math.round(WEIGHT_MILESTONE_STEP * 100)) / 100,
    fromDay: best.day,
    day: best.day,
    startKg,
    startDay,
    changeKg: best.change,
  };
}

/**
 * Every health best of the data up to `toDay` (default: all of it), in HEALTH_BEST_KEYS order. The first window or
 * streak that reaches a best keeps it: a later one only counts when it is strictly better.
 */
export function computeBests(input: BestsInput, toDay?: string): HealthBest[] {
  const out: HealthBest[] = [];
  const add = (key: HealthBestKey, s: MeasureSeries | null, w: { value: number; fromDay: string; day: string } | null, extra?: Partial<HealthBest>) => {
    if (s && w) out.push({ key, metric: s.metric, value: w.value, fromDay: w.fromDay, day: w.day, ...extra });
  };
  add('restingHr7d', input.restingHr, extremeRollingMean(upTo(input.restingHr, toDay), BEST_WINDOW_DAYS, BEST_WINDOW_MIN_VALUES, 'min'));
  add('hrv7d', input.hrv, extremeRollingMean(upTo(input.hrv, toDay), BEST_WINDOW_DAYS, BEST_WINDOW_MIN_VALUES, 'max'));
  let vo2: DayValue | null = null;
  for (const p of upTo(input.vo2max, toDay)) if (!vo2 || p.value > vo2.value) vo2 = p;
  add('vo2max', input.vo2max, vo2 && { value: vo2.value, fromDay: vo2.day, day: vo2.day });
  const steps = longestStreak(upTo(input.steps, toDay), (v) => v >= STEP_STREAK_TARGET);
  add('stepStreak', input.steps, steps && steps.value >= MIN_STREAK_DAYS ? steps : null, { target: STEP_STREAK_TARGET });
  const sleep = longestStreak(upTo(input.sleep, toDay), (v) => v >= input.sleepGoalMin);
  add('sleepStreak', input.sleep, sleep && sleep.value >= MIN_STREAK_DAYS ? sleep : null, { target: input.sleepGoalMin });
  if (input.weight) {
    const w = weightMilestone(input.weight.metric, upTo(input.weight, toDay));
    if (w) out.push(w);
  }
  return out;
}

/** True when `a` is a better value of the same best than `b`. */
export function betterBest(key: HealthBestKey, a: number, b: number): boolean {
  if (key === 'restingHr7d') return a < b;
  if (key === 'weightMilestone') return Math.abs(a) > Math.abs(b) + 1e-9;
  return a > b;
}

/** All history of the measures behind the bests, up to `asOf`. */
export function loadBestsInput(db: Db, athleteId: number, asOf: string): BestsInput {
  const nonEmpty = (s: MeasureSeries) => (s.points.length ? s : null);
  const weight = dailySeries(db, athleteId, HK.bodyMass, '0000-01-01', asOf, [20, 400]);
  return {
    restingHr: nonEmpty(loadMeasure(db, athleteId, 'restingHr', asOf, null)),
    hrv: nonEmpty(loadMeasure(db, athleteId, 'hrv', asOf, null)),
    vo2max: nonEmpty(loadMeasure(db, athleteId, 'vo2max', asOf, null)),
    steps: nonEmpty(loadMeasure(db, athleteId, 'steps', asOf, null)),
    sleep: nonEmpty(loadMeasure(db, athleteId, 'sleep', asOf, null)),
    weight: weight.length ? { metric: HK.bodyMass, end: asOf, points: weight } : null,
    sleepGoalMin: sleepGoal(db, athleteId).min,
  };
}

export function buildBests(db: Db, athleteId: number): HealthBestsResponse {
  const { asOf } = trendAnchors(db, athleteId);
  if (!asOf) return { asOf: null, bests: [] };
  return { asOf, bests: computeBests(loadBestsInput(db, athleteId, asOf)) };
}
