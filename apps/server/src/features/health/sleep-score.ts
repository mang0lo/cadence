/**
 * Sleep score, sleep debt and tonight's sleep need – pure functions, no database access (data loading: sleep.ts;
 * tests: test/health-sleep-score.test.ts). Apple's own sleep score is not part of the export, so Cadence computes one
 * for every night, past ones and other sources' (COROS, sleep apps) included.
 *
 * Score (0–100) of a main night with time asleep, from three parts (the split of Apple's score):
 *  - duration       50 points: time asleep against the sleep goal; full points from the goal on, falling off
 *                   with the deficit to the power of 1.5 (half the goal or less = 0): a few minutes cost little, a
 *                   short night a lot;
 *  - bedtime        30 points: going to bed at the usual time = the median bedtime of the up to 14 timed nights in the
 *                   28 days before (at least 5); full points within 15 min of it, none from 2 h away;
 *  - interruptions  20 points: half for the time awake between falling asleep and the final awakening (full up to
 *                   10 min, none from 60 min), half for the awakenings of at least a minute (full up to 3, none from
 *                   15). Nights a device reports as totals (COROS) are judged on their awake time alone.
 * Without a bedtime part (COROS nights have no times; too few nights before) the two others are re-weighted to 100
 * (71 + 29). Every part is rounded to whole points and the score is their sum, so the parts always add up.
 *
 * Debt: over the 14 nights up to a day, a night below the goal adds its deficit, a night above it pays back half its
 * surplus (at most 1 h); the debt never goes below zero – sleep cannot be banked. Days without a night change nothing.
 * Need of the next night = goal + a quarter of the debt (at most 1 h) + 30 min after an unusually hard training day
 * (the readiness model's rule, `isHardDay`).
 */
import {
  SLEEP_SCORE_BANDS,
  dayFromNumber,
  dayNumber,
  median,
  midnightOffsetMin,
  type SleepDebt,
  type SleepDebtModelInfo,
  type SleepNeed,
  type SleepScore,
  type SleepScoreBand,
} from '@cadence/shared';
import { isHardDay } from './readiness';

// ---------------------------------------------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------------------------------------------

/** Nominal points of the parts (sum 100) and the re-weighted ones without a bedtime part. */
export const SCORE_POINTS = { duration: 50, bedtime: 30, interruptions: 20 } as const;
export const SCORE_POINTS_UNTIMED = { duration: 71, interruptions: 29 } as const;

/** Duration: no points at this share of the goal or less; the deficit counts with this power. */
const DURATION_ZERO_SHARE = 0.5;
const DURATION_POWER = 1.5;

/** Bedtime baseline: up to this many timed nights of the BEDTIME_DAYS days before, at least BEDTIME_MIN_NIGHTS. */
export const BEDTIME_NIGHTS = 14;
export const BEDTIME_DAYS = 28;
export const BEDTIME_MIN_NIGHTS = 5;
/** Full bedtime points within this many minutes of the usual bedtime, none from BEDTIME_ZERO_MIN on. */
const BEDTIME_FULL_MIN = 15;
const BEDTIME_ZERO_MIN = 120;

/** Interruptions: time awake (seconds) and awakenings for full / no points. */
const AWAKE_FULL_S = 10 * 60;
const AWAKE_ZERO_S = 60 * 60;
const AWAKENINGS_FULL = 3;
const AWAKENINGS_ZERO = 15;

/** Debt window and payback of surplus nights. */
export const DEBT_NIGHTS = 14;
const PAYBACK_SHARE = 0.5;
const PAYBACK_CAP_S = 3600;
/** Need: share of the debt to catch up in one night (at most NEED_CAP_S) and the add-on after a hard training day. */
const NEED_SHARE = 0.25;
const NEED_CAP_S = 3600;
const TRAINING_S = 30 * 60;

export function sleepDebtModelInfo(): SleepDebtModelInfo {
  return {
    windowNights: DEBT_NIGHTS,
    paybackShare: PAYBACK_SHARE,
    paybackCapS: PAYBACK_CAP_S,
    needShare: NEED_SHARE,
    needCapS: NEED_CAP_S,
    trainingS: TRAINING_S,
  };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function sleepScoreBand(score: number): SleepScoreBand {
  for (const b of SLEEP_SCORE_BANDS) if (score >= b.min) return b.key;
  return 'poor';
}

// ---------------------------------------------------------------------------------------------------------------
// Score
// ---------------------------------------------------------------------------------------------------------------

/** What the score needs of a night (a SleepNight has all of it). */
export interface ScoreNightInput {
  /** Local day of waking up. */
  day: string;
  kind: 'night' | 'nap';
  bedTs: number;
  tzBedMin: number;
  onsetTs: number | null;
  finalTs: number | null;
  asleepS: number;
  /** In bed but awake (Apple: latency and lying awake included; COROS: the reported awake time). */
  awakeS: number;
  awakenings: number;
  /** False for nights without real bed / wake times (COROS totals). */
  timed: boolean;
}

/** Duration ratio 0..1: 1 from the goal on, falling off to 0 at half the goal. */
export function durationRatio(asleepS: number, goalS: number): number {
  if (!(goalS > 0) || asleepS >= goalS) return 1;
  const span = goalS * (1 - DURATION_ZERO_SHARE);
  return clamp01(1 - Math.min(1, (goalS - asleepS) / span) ** DURATION_POWER);
}

/** Bedtime ratio 0..1 of a deviation from the usual bedtime (minutes, ≥ 0). */
export function bedtimeRatio(deviationMin: number): number {
  return clamp01(1 - (deviationMin - BEDTIME_FULL_MIN) / (BEDTIME_ZERO_MIN - BEDTIME_FULL_MIN));
}

/** Interruptions ratio 0..1 from the time awake (seconds) and the awakenings (null = not reported). */
export function interruptionsRatio(awakeS: number, awakenings: number | null): number {
  const awake = clamp01(1 - (awakeS - AWAKE_FULL_S) / (AWAKE_ZERO_S - AWAKE_FULL_S));
  if (awakenings === null) return awake;
  const count = clamp01(1 - (awakenings - AWAKENINGS_FULL) / (AWAKENINGS_ZERO - AWAKENINGS_FULL));
  return (awake + count) / 2;
}

/** Shortest signed distance b − a between two clock times in minutes (−720 … 720). */
function clockDiff(a: number, b: number): number {
  const d = (((b - a) % 1440) + 1440) % 1440;
  return d > 720 ? d - 1440 : d;
}

/** Into −720 … 719, the range of midnightOffsetMin. */
const wrapOffset = (m: number) => ((((m + 720) % 1440) + 1440) % 1440) - 720;

/**
 * Median of clock times (minutes from midnight) that may lie on both sides of the wrap at noon (day sleepers): the
 * times are unwrapped to within 12 h of their circular mean before the median is taken, so neither their order nor
 * one far-off time (a day sleep after a night shift) moves the result. Null for no times.
 */
export function clockMedian(times: readonly number[]): number | null {
  if (!times.length) return null;
  let x = 0;
  let y = 0;
  for (const t of times) {
    const a = (t / 1440) * 2 * Math.PI;
    x += Math.cos(a);
    y += Math.sin(a);
  }
  const ref = (Math.atan2(y, x) / (2 * Math.PI)) * 1440;
  // whole days only, so the times stay exact
  return wrapOffset(median(times.map((t) => t + 1440 * Math.round((ref - t) / 1440)))!);
}

/** Bedtime of a night in minutes from local midnight (negative = before midnight). */
export const bedtimeOf = (n: Pick<ScoreNightInput, 'bedTs' | 'tzBedMin'>): number => midnightOffsetMin(n.bedTs, n.tzBedMin);

/** Time awake between falling asleep and the final awakening; COROS nights (no times): the reported awake time. */
export function awakeAfterOnsetS(n: ScoreNightInput): number {
  if (n.timed && n.onsetTs !== null && n.finalTs !== null) return Math.max(0, n.finalTs - n.onsetTs - n.asleepS);
  return Math.max(0, n.awakeS);
}

/**
 * Score of one night. `bedtimes` = bedtimes (minutes from midnight) of the timed nights the usual bedtime is taken
 * from. Null for naps and nights without time asleep.
 */
export function sleepScore(n: ScoreNightInput, goalS: number, bedtimes: readonly number[]): SleepScore | null {
  if (n.kind !== 'night' || !(n.asleepS > 0)) return null;
  const usual = n.timed && bedtimes.length >= BEDTIME_MIN_NIGHTS ? clockMedian(bedtimes) : null;
  const bedtimeMissing: SleepScore['bedtimeMissing'] = !n.timed ? 'untimed' : usual === null ? 'baseline' : null;
  const max = usual === null ? { ...SCORE_POINTS_UNTIMED, bedtime: 0 } : SCORE_POINTS;

  const awakeS = awakeAfterOnsetS(n);
  const awakenings = n.timed ? n.awakenings : null;
  const duration = Math.round(durationRatio(n.asleepS, goalS) * max.duration);
  const interruptions = Math.round(interruptionsRatio(awakeS, awakenings) * max.interruptions);
  let bedtime: SleepScore['bedtime'] = null;
  if (usual !== null) {
    const bedtimeMin = bedtimeOf(n);
    const deviationMin = Math.abs(clockDiff(usual, bedtimeMin));
    bedtime = {
      points: Math.round(bedtimeRatio(deviationMin) * max.bedtime),
      max: max.bedtime,
      bedtimeMin,
      usualMin: Math.round(usual),
      deviationMin: Math.round(deviationMin),
      nights: bedtimes.length,
    };
  }
  const score = duration + interruptions + (bedtime?.points ?? 0);
  return {
    score,
    band: sleepScoreBand(score),
    duration: { points: duration, max: max.duration, asleepS: Math.round(n.asleepS), goalS: Math.round(goalS) },
    bedtime,
    bedtimeMissing,
    interruptions: { points: interruptions, max: max.interruptions, awakenings, awakeS: Math.round(awakeS) },
  };
}

/**
 * Scores of a list of nights (any order, naps included → null), each night's usual bedtime taken from the timed main
 * nights before it: up to BEDTIME_NIGHTS of the BEDTIME_DAYS days before its wake-up day. To score the nights from a
 * day on, pass the nights of the BEDTIME_DAYS days before as well.
 */
export function scoreNights<N extends ScoreNightInput>(nights: readonly N[], goalS: number): Map<N, SleepScore | null> {
  const timed = nights
    .filter((n) => n.kind === 'night' && n.timed && n.asleepS > 0)
    .map((n) => ({ dn: dayNumber(n.day), bed: bedtimeOf(n) }))
    .sort((a, b) => a.dn - b.dn);
  const out = new Map<N, SleepScore | null>();
  for (const n of nights) {
    const dn = dayNumber(n.day);
    // first timed night on or after the night's day (binary search), then back over the nights before it
    let lo = 0;
    let hi = timed.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (timed[mid]!.dn < dn) lo = mid + 1;
      else hi = mid;
    }
    const before: number[] = [];
    for (let i = lo - 1; i >= 0 && before.length < BEDTIME_NIGHTS && timed[i]!.dn >= dn - BEDTIME_DAYS; i--)
      before.push(timed[i]!.bed);
    out.set(n, sleepScore(n, goalS, before));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Debt and need
// ---------------------------------------------------------------------------------------------------------------

/**
 * Sleep debt over the DEBT_NIGHTS days up to `day` from the main nights (`asleepS` per wake-up day; other days are
 * ignored). Null when no night of the window has time asleep.
 */
export function sleepDebt(
  nights: readonly { day: string; asleepS: number }[],
  goalS: number,
  day: string,
): SleepDebt | null {
  const byDay = new Map<string, number>();
  for (const n of nights) if (n.asleepS > 0) byDay.set(n.day, n.asleepS);
  const end = dayNumber(day);
  let debt = 0;
  let tracked = 0;
  const out: SleepDebt['nights'] = [];
  for (let dn = end - DEBT_NIGHTS + 1; dn <= end; dn++) {
    const d = dayFromNumber(dn);
    const asleep = byDay.get(d);
    if (asleep === undefined) {
      out.push({ day: d, asleepS: null, balanceS: null, debtS: Math.round(debt) });
      continue;
    }
    tracked++;
    const balance = asleep - goalS;
    debt = balance < 0 ? debt - balance : Math.max(0, debt - Math.min(balance * PAYBACK_SHARE, PAYBACK_CAP_S));
    out.push({ day: d, asleepS: Math.round(asleep), balanceS: Math.round(balance), debtS: Math.round(debt) });
  }
  if (!tracked) return null;
  return { day, goalS: Math.round(goalS), debtS: Math.round(debt), nights: out, tracked };
}

/**
 * Sleep need of the night after `debt.day`: the goal, a share of the debt and an add-on when the training of that day
 * was unusually hard. `loads` = relative effort per local day.
 */
export function sleepNeed(
  debt: Pick<SleepDebt, 'day' | 'debtS' | 'goalS'>,
  loads: readonly { day: string; value: number }[],
): SleepNeed {
  const loadByDay = new Map<number, number>();
  for (const l of loads) loadByDay.set(dayNumber(l.day), (loadByDay.get(dayNumber(l.day)) ?? 0) + l.value);
  const dn = dayNumber(debt.day);
  const load = loadByDay.get(dn);
  const debtS = Math.round(Math.min(debt.debtS * NEED_SHARE, NEED_CAP_S));
  const trainingS = isHardDay(loadByDay, dn) ? TRAINING_S : 0;
  return {
    day: dayFromNumber(dn + 1),
    needS: debt.goalS + debtS + trainingS,
    goalS: debt.goalS,
    debtS,
    trainingS,
    load: load !== undefined && load > 0 ? Math.round(load * 10) / 10 : null,
  };
}
