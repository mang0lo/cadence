import {
  blockMeans,
  mean,
  stdev,
  type DayValue,
  type HealthHighlight,
  type HealthTrend,
  type HealthTrendKey,
} from '@cadence/shared';

/**
 * Rules and thresholds of the Trends card, the highlights and the health bests (pure, no database). Everything is
 * computed on read from daily values; see trends.ts, bests.ts and findings.ts for the data.
 */

// ---- Trends ------------------------------------------------------------------------------------------------

/** The Trends card compares the mean of the last 90 days with the mean of the last 365 (the 90 included). */
export const RECENT_DAYS = 90;
export const BASELINE_DAYS = 365;

/** A trend counts as up or down from half a standard deviation of the baseline's daily values (per run). */
export const TREND_MIN_EFFECT = 0.5;

/**
 * Values a trend needs: in the recent window, and in the older part of the baseline (days 91–365) — without that a
 * baseline would only repeat the recent days. Daily measures (resting HR, HRV, steps, walking speed, sleep) have a
 * value on most days; VO₂max is estimated a few times a week; runs are counted per run.
 */
export const TREND_MIN_VALUES = {
  daily: { recent: 20, older: 30 },
  sparse: { recent: 3, older: 6 },
  runs: { recent: 3, older: 6 },
} as const;
export type TrendDensity = keyof typeof TREND_MIN_VALUES;

/** Pace at the same heart rate: runs whose average heart rate lies within ± this many bpm of the 365-day median. */
export const PACE_HR_HALF_BAND = 5;

/** Runs that count for the pace trends: at least 1 km and 10 minutes, speed and heart rate in a plausible range. */
export const RUN_MIN_DISTANCE_M = 1000;
export const RUN_MIN_TIME_S = 600;
export const RUN_SPEED_RANGE: readonly [number, number] = [1, 7];
export const RUN_HR_RANGE: readonly [number, number] = [80, 220];

export function trendDirection(effect: number | null): HealthTrend['direction'] {
  if (effect === null) return null;
  if (Math.abs(effect) < TREND_MIN_EFFECT) return 'stable';
  return effect > 0 ? 'up' : 'down';
}

export const toneOf = (direction: 'up' | 'down', better: 'up' | 'down'): 'good' | 'bad' =>
  direction === better ? 'good' : 'bad';

// ---- Highlights ----------------------------------------------------------------------------------------------

/** At most this many highlights, strongest first. */
export const MAX_HIGHLIGHTS = 5;

/**
 * Sustained deviation ("Resting HR 4 bpm below your usual for 3 weeks"): the mean of each of the latest weeks lies
 * beyond one standard deviation of the 365-day daily values from their mean (the usual), in the same direction,
 * for at least two weeks in a row. A week needs 4 days with values; the usual needs a full trend baseline.
 */
export const DEVIATION_SD = 1;
export const DEVIATION_MIN_WEEKS = 2;
export const DEVIATION_MAX_WEEKS = 12;
export const WEEK_MIN_VALUES = 4;
export const DEVIATION_KEYS: readonly HealthTrendKey[] = ['restingHr', 'hrv', 'sleep', 'steps'];

/** A trend becomes a highlight when the 90-day mean is a full standard deviation away from the 365-day mean. */
export const TREND_HIGHLIGHT_EFFECT = 1;

/**
 * Training volume ("You ran 25 % more in the last 30 days than your 3-month average"): distance (time for sports
 * without one) of the last 30 days against the average 30 days of the 90 before them, for the two sports with the
 * most time in those 90 days; at least 6 activities of the sport there and a change of 20 %.
 */
export const VOLUME_RECENT_DAYS = 30;
export const VOLUME_BASE_DAYS = 90;
export const VOLUME_MIN_CHANGE = 0.2;
export const VOLUME_MIN_BASE_ACTIVITIES = 6;
export const VOLUME_MAX_SPORTS = 2;

/** A health best set within the last 14 days of its measure, with 90 days of that measure before it. */
export const BEST_RECENT_DAYS = 14;
export const BEST_MIN_HISTORY_DAYS = 90;
/** Bests rank above most other findings: about as strong as a change of two standard deviations. */
export const BEST_SCORE = 2;

export interface Deviation {
  direction: 'up' | 'down';
  /** Full weeks in a row beyond the threshold, the newest ending on `end`. */
  weeks: number;
  /** Mean of those weeks − usual. */
  diff: number;
  usual: number;
  sd: number;
  /** First day of the oldest of those weeks. */
  fromDay: string;
}

/**
 * The sustained deviation of a daily measure up to `end` (see DEVIATION_SD); null when the latest week is within the
 * usual range or there is too little data. `baseline` = the values of the 365 days up to `end`.
 */
export function deviationOf(baseline: readonly DayValue[], end: string): Deviation | null {
  const vals = baseline.map((p) => p.value);
  const usual = mean(vals);
  const sd = stdev(vals);
  if (usual === null || sd === null || sd <= 0 || vals.length < TREND_MIN_VALUES.daily.older + TREND_MIN_VALUES.daily.recent)
    return null;
  const weeks = blockMeans(baseline, end, 7, DEVIATION_MAX_WEEKS, WEEK_MIN_VALUES);
  let direction: 'up' | 'down' | null = null;
  let n = 0;
  const inside: number[] = [];
  for (const w of weeks) {
    if (w.mean === null) break;
    const d = w.mean - usual;
    if (Math.abs(d) < DEVIATION_SD * sd) break;
    const dir = d > 0 ? 'up' : 'down';
    if (direction && dir !== direction) break;
    direction = dir;
    n++;
  }
  if (!direction || n < DEVIATION_MIN_WEEKS) return null;
  const fromDay = weeks[n - 1]!.fromDay;
  for (const p of baseline) if (p.day >= fromDay && p.day <= end) inside.push(p.value);
  return { direction, weeks: n, diff: mean(inside)! - usual, usual, sd, fromDay };
}

/** Relative change of a 30-day volume against the average 30 days of the base window; null without a base. */
export function volumeChange(recent: number, base: number): number | null {
  const avg = (base * VOLUME_RECENT_DAYS) / VOLUME_BASE_DAYS;
  return avg > 0 ? recent / avg - 1 : null;
}

/** Strongest first, one highlight per measure (the first of a measure wins), at most MAX_HIGHLIGHTS. */
export function rankHighlights(items: HealthHighlight[], max = MAX_HIGHLIGHTS): HealthHighlight[] {
  const seen = new Set<string>();
  const out: HealthHighlight[] = [];
  for (const h of [...items].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))) {
    if (seen.has(h.key)) continue;
    seen.add(h.key);
    out.push(h);
    if (out.length >= max) break;
  }
  return out;
}

// ---- Health bests --------------------------------------------------------------------------------------------

/** The resting HR and HRV bests are 7-day means of days with values, at least 4 of them. */
export const BEST_WINDOW_DAYS = 7;
export const BEST_WINDOW_MIN_VALUES = 4;
/** A step streak counts days with at least 10,000 steps; a sleep streak nights that reach the sleep goal. */
export const STEP_STREAK_TARGET = 10_000;
/** Shorter streaks are no best worth listing. */
export const MIN_STREAK_DAYS = 2;
/**
 * Weight milestones: the 7-day mean weight reached another 5 % below or above the start weight (the mean of the
 * first week with weights). Neutral: whether losing or gaining is the goal is the athlete's business.
 */
export const WEIGHT_MILESTONE_STEP = 0.05;
export const WEIGHT_START_DAYS = 7;
