import {
  HEALTH_TREND_KEYS,
  mean,
  median,
  periodKeys,
  shiftDay,
  stdev,
  type DayValue,
  type HealthTrend,
  type HealthTrendKey,
  type HealthTrendMonth,
  type HealthTrendsResponse,
} from '@cadence/shared';
import { dataHorizon, familyOf, lastCompleteDay, sourceEnd } from '../../core/coverage';
import { getSettings } from '../../core/settings';
import { heartMetric } from '../../core/sources';
import { all, type Db } from '../../db/db';
import { localDay, nowSec } from '../../lib/time';
import {
  BASELINE_DAYS,
  PACE_HR_HALF_BAND,
  RECENT_DAYS,
  RUN_HR_RANGE,
  RUN_MIN_DISTANCE_M,
  RUN_MIN_TIME_S,
  RUN_SPEED_RANGE,
  TREND_MIN_EFFECT,
  TREND_MIN_VALUES,
  trendDirection,
  type TrendDensity,
} from './highlights';
import { dataRange } from './util';

export const WALKING_SPEED = 'HKQuantityTypeIdentifierWalkingSpeed';

/** Plausible daily values (canonical units); anything outside is a measurement error. */
const PLAUSIBLE: Record<string, readonly [number, number]> = {
  restingHr: [25, 140],
  hrv: [3, 300],
  vo2max: [10, 95],
  steps: [1, 150_000],
  walkingSpeed: [0.2, 3],
  sleep: [30, 1080],
};

const BETTER: Record<HealthTrendKey, 'up' | 'down'> = {
  restingHr: 'down',
  hrv: 'up',
  vo2max: 'up',
  steps: 'up',
  walkingSpeed: 'up',
  sleep: 'up',
  runPace: 'up',
  runPaceAtHr: 'up',
};

const DENSITY: Record<HealthTrendKey, TrendDensity> = {
  restingHr: 'daily',
  hrv: 'daily',
  vo2max: 'sparse',
  steps: 'daily',
  walkingSpeed: 'daily',
  sleep: 'daily',
  runPace: 'runs',
  runPaceAtHr: 'runs',
};

/** One measure's values: a daily_metrics key (or 'sleep' / 'runs'), the last day its windows may use, its points. */
export interface MeasureSeries {
  metric: string;
  end: string;
  /** Sorted by day; runs: one point per run (several on one day). */
  points: DayValue[];
}

export interface RunPoint {
  day: string;
  speed: number;
  hr: number | null;
}

/** Visible runs since `fromDay` that count for the pace trends (see RUN_* in highlights.ts), oldest first. */
export function loadRuns(db: Db, athleteId: number, fromDay: string): RunPoint[] {
  const rows = all<{ start_ts: number; tz_min: number; distance_m: number; time_s: number; avg_hr: number | null }>(
    db,
    `SELECT start_ts, tz_min, distance_m, COALESCE(NULLIF(moving_s, 0), duration_s) AS time_s, avg_hr FROM workouts
     WHERE athlete_id = ? AND sport = 'run' AND hidden = 0 AND duplicate_of IS NULL AND start_ts >= ?
       AND distance_m >= ? AND COALESCE(NULLIF(moving_s, 0), duration_s) >= ?
     ORDER BY start_ts`,
    // a day earlier in UTC: offsets reach −12 h
    [athleteId, (Date.parse(`${fromDay}T00:00:00Z`) / 1000) - 86_400, RUN_MIN_DISTANCE_M, RUN_MIN_TIME_S],
  );
  const out: RunPoint[] = [];
  for (const r of rows) {
    const day = localDay(r.start_ts, r.tz_min);
    const speed = r.distance_m / r.time_s;
    if (day < fromDay || speed < RUN_SPEED_RANGE[0] || speed > RUN_SPEED_RANGE[1]) continue;
    const hr = r.avg_hr !== null && r.avg_hr >= RUN_HR_RANGE[0] && r.avg_hr <= RUN_HR_RANGE[1] ? r.avg_hr : null;
    out.push({ day, speed, hr });
  }
  return out;
}

/** Daily values of a daily_metrics key (or 'sleep': minutes asleep per night) within a plausible range. */
export function dailySeries(db: Db, athleteId: number, metric: string, from: string, to: string, range: readonly [number, number]): DayValue[] {
  if (metric === 'sleep')
    return all<DayValue>(
      db,
      `SELECT day, asleep_s / 60.0 AS value FROM health_sleep_nights
       WHERE athlete_id = ? AND kind = 'night' AND day >= ? AND day <= ? AND asleep_s / 60.0 BETWEEN ? AND ? ORDER BY day`,
      [athleteId, from, to, range[0], range[1]],
    );
  return all<DayValue>(
    db,
    `SELECT day, value FROM daily_metrics
     WHERE athlete_id = ? AND metric = ? AND day >= ? AND day <= ? AND value BETWEEN ? AND ? ORDER BY day`,
    [athleteId, metric, from, to, range[0], range[1]],
  );
}

/** The anchors of the windows: the latest day with health data, and where the training data ends. */
export function trendAnchors(db: Db, athleteId: number): { asOf: string | null; training: string | null } {
  const training = dataHorizon(db, athleteId);
  return { asOf: dataRange(db, athleteId).asOf ?? training, training };
}

/**
 * The daily_metrics key of a health measure and the last day its windows may use: cumulative metrics (steps) end at
 * the last complete day of their own source (an export taken at 08:00 holds only that morning), others at `asOf`.
 */
export function measureMetric(db: Db, athleteId: number, key: HealthTrendKey, asOf: string): { metric: string; end: string } {
  const settings = getSettings(db, athleteId);
  const metric =
    key === 'restingHr' || key === 'hrv' || key === 'vo2max' || key === 'steps'
      ? heartMetric(db, athleteId, key, settings)
      : key === 'walkingSpeed'
        ? WALKING_SPEED
        : key === 'sleep'
          ? 'sleep'
          : 'runs';
  if (key !== 'steps') return { metric, end: asOf };
  const now = nowSec();
  const src = sourceEnd(db, athleteId, familyOf(metric), now);
  const complete = src ? lastCompleteDay(src, now) : null;
  return { metric, end: complete && complete < asOf ? complete : asOf };
}

export type HealthMeasureKey = Exclude<HealthTrendKey, 'runPace' | 'runPaceAtHr'>;

/** Daily values of a health measure: the last `days` days up to the end of its windows (null = all history). */
export function loadMeasure(db: Db, athleteId: number, key: HealthMeasureKey, asOf: string, days: number | null): MeasureSeries {
  const { metric, end } = measureMetric(db, athleteId, key, asOf);
  const from = days === null ? '0000-01-01' : shiftDay(end, -(days - 1));
  return { metric, end, points: dailySeries(db, athleteId, metric, from, end, PLAUSIBLE[key]!) };
}

/** Monthly means of the points between two days, gap-free and oldest first. */
function monthsOf(points: readonly DayValue[], from: string, to: string): HealthTrendMonth[] {
  const by = new Map<string, number[]>();
  for (const p of points) {
    if (p.day < from || p.day > to) continue;
    const k = p.day.slice(0, 7);
    const arr = by.get(k);
    if (arr) arr.push(p.value);
    else by.set(k, [p.value]);
  }
  return periodKeys(from, to, 'month', 1).map((k) => {
    const vals = by.get(k.slice(0, 7)) ?? [];
    return { month: k.slice(0, 7), value: mean(vals), n: vals.length };
  });
}

/**
 * Recent (90 days) against baseline (365 days, the recent ones included), both ending on `end`: the means, the
 * baseline's standard deviation and the change in standard deviations. Without enough values the numbers that exist
 * are kept and `direction` is null.
 */
export function compareTrend(
  points: readonly DayValue[],
  end: string,
  density: TrendDensity,
): Pick<HealthTrend, 'recent' | 'recentN' | 'baseline' | 'baselineN' | 'sd' | 'diff' | 'effect' | 'direction' | 'toDay' | 'months'> {
  const baseFrom = shiftDay(end, -(BASELINE_DAYS - 1));
  const recentFrom = shiftDay(end, -(RECENT_DAYS - 1));
  const base: number[] = [];
  const recent: number[] = [];
  for (const p of points) {
    if (p.day < baseFrom || p.day > end) continue;
    base.push(p.value);
    if (p.day >= recentFrom) recent.push(p.value);
  }
  const need = TREND_MIN_VALUES[density];
  const enough = recent.length >= need.recent && base.length - recent.length >= need.older;
  const r = mean(recent);
  const b = mean(base);
  const sd = stdev(base);
  const diff = r !== null && b !== null ? r - b : null;
  const effect = enough && diff !== null && sd !== null && sd > 0 ? diff / sd : null;
  return {
    recent: r,
    recentN: recent.length,
    baseline: b,
    baselineN: base.length,
    sd,
    diff,
    effect,
    direction: trendDirection(effect),
    toDay: end,
    months: monthsOf(points, baseFrom, end),
  };
}

/** The heart-rate band of the pace-at-HR trend: ± PACE_HR_HALF_BAND around the median of the baseline's runs. */
export function paceHrBand(runs: readonly RunPoint[], end: string): { lo: number; hi: number } | null {
  const baseFrom = shiftDay(end, -(BASELINE_DAYS - 1));
  const m = median(runs.filter((r) => r.hr !== null && r.day >= baseFrom && r.day <= end).map((r) => r.hr!));
  if (m === null) return null;
  const mid = Math.round(m);
  return { lo: mid - PACE_HR_HALF_BAND, hi: mid + PACE_HR_HALF_BAND };
}

/** The baseline window of every trend measure that has values, in HEALTH_TREND_KEYS order. */
export interface TrendSeries {
  asOf: string | null;
  /** Where the training data ends (runs, volume): the later of asOf and the data horizon. */
  trainingEnd: string | null;
  measures: { key: HealthTrendKey; series: MeasureSeries; hrBand?: { lo: number; hi: number } | null }[];
}

export function loadTrendSeries(db: Db, athleteId: number): TrendSeries {
  const { asOf, training } = trendAnchors(db, athleteId);
  if (!asOf) return { asOf, trainingEnd: training, measures: [] };
  const runEnd = training && training > asOf ? training : asOf;
  const runs = loadRuns(db, athleteId, shiftDay(runEnd, -(BASELINE_DAYS - 1)));
  const band = paceHrBand(runs, runEnd);
  const measures: TrendSeries['measures'] = [];
  for (const key of HEALTH_TREND_KEYS) {
    if (key === 'runPace') {
      const points = runs.map((r) => ({ day: r.day, value: r.speed }));
      if (points.length) measures.push({ key, series: { metric: 'runs', end: runEnd, points } });
    } else if (key === 'runPaceAtHr') {
      if (!band) continue;
      const points = runs.filter((r) => r.hr !== null && r.hr >= band.lo && r.hr <= band.hi).map((r) => ({ day: r.day, value: r.speed }));
      if (points.length) measures.push({ key, series: { metric: 'runs', end: runEnd, points }, hrBand: band });
    } else {
      const series = loadMeasure(db, athleteId, key, asOf, BASELINE_DAYS);
      if (series.points.length) measures.push({ key, series });
    }
  }
  return { asOf, trainingEnd: runEnd, measures };
}

/** One trend of the card. */
export function trendOf(m: TrendSeries['measures'][number]): HealthTrend {
  return {
    key: m.key,
    metric: m.series.metric,
    better: BETTER[m.key],
    ...compareTrend(m.series.points, m.series.end, DENSITY[m.key]),
    ...(m.hrBand !== undefined ? { hrBand: m.hrBand } : {}),
  };
}

/** Every trend of the card (measures without any value are left out). */
export function buildTrends(db: Db, athleteId: number, loaded = loadTrendSeries(db, athleteId)): HealthTrendsResponse {
  return {
    asOf: loaded.asOf,
    recentDays: RECENT_DAYS,
    baselineDays: BASELINE_DAYS,
    minEffect: TREND_MIN_EFFECT,
    trends: loaded.measures.map(trendOf),
  };
}

export { BETTER as TREND_BETTER };
