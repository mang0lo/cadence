/**
 * Week and month in review: a finished week or month at a glance — totals against the previous period and the
 * average of the 4 weeks / 3 months before, by sport; every day with its activities and notes; highlights, records
 * and medals, trophies, new explorer tiles, goals, the change in fitness and form, and the health averages. Built from
 * the helpers of the year in review (year.ts) for any range of days.
 */
import {
  REVIEW_AVERAGE_PERIODS,
  reviewKeyOf,
  reviewRange,
  shiftReviewKey,
  type FitnessPoint,
  type PeriodDay,
  type PeriodGoal,
  type PeriodReview,
  type PeriodSport,
  type PeriodWorkout,
  type ReviewPeriod,
  type SportTotals,
  type YearTotals,
} from '@cadence/shared';
import { all, get, type Db } from '../../db/db';
import { badRequest, notFound } from '../../lib/http';
import { localDay } from '../../lib/time';
import { trainingLoad } from '../progress/math';
import { firstDataDay, loadDaily, loadWorkoutsByDay, resolveDays, weekStartOfAthlete, type DetailedWorkout } from './data';
import { daysBetween, epoch, minDay, plusDays, TZ_MARGIN_S, utcMidnight } from './days';
import { goalReached, goalValue, isChecked, rowsIn, type DailyRow } from './goals';
import { listGoals, loadChecks } from './goals-service';
import { achievementsProvisional, ensureAchievements, readAchievements } from './trophies';
import { efforts, healthSummary, maxBy, ringDays, totalsOf, workoutRef } from './year';

type Range = { start: string; end: string };

/**
 * The latest finished period: it ends on or before the last day the data covers, and before today (today is not over
 * yet). With an older export that is the last period the export covers completely. Null when no period a key can name
 * (1970 – 2200) ends by then.
 */
export function latestReviewKey(period: ReviewPeriod, days: { today: string; asOf: string }, weekStart: 0 | 1): string | null {
  const last = days.asOf < days.today ? days.asOf : plusDays(days.today, -1);
  const key = reviewKeyOf(period, last, weekStart);
  const range = reviewRange(period, key, weekStart);
  if (!range) return null;
  const latest = range.end <= last ? key : shiftReviewKey(period, key, weekStart, -1);
  return latest && reviewRange(period, latest, weekStart) ? latest : null;
}

/** The first `length` days of a period (the part a running period has reached), the whole period without a length. */
export function leadingDays(r: Range, length: number | null): Range {
  return length === null ? r : { start: r.start, end: minDay(r.end, plusDays(r.start, length - 1)) };
}

const zeroSport = (): SportTotals => ({ count: 0, durationS: 0, distanceM: 0, elevationM: 0 });

function sportTotals(rows: DailyRow[]): Map<string, SportTotals> {
  const out = new Map<string, SportTotals>();
  for (const r of rows) {
    if (r.count <= 0) continue;
    const s = out.get(r.sport) ?? zeroSport();
    s.count += r.count;
    s.durationS += r.durationS;
    s.distanceM += r.distanceM;
    s.elevationM += r.elevationM;
    out.set(r.sport, s);
  }
  return out;
}

/** Mean of several periods' totals (active days may be fractional), null without periods. */
export function meanTotals(list: YearTotals[]): YearTotals | null {
  if (!list.length) return null;
  const n = list.length;
  const sum = (k: keyof YearTotals) => list.reduce((s, t) => s + t[k], 0) / n;
  return {
    activities: sum('activities'),
    activeDays: sum('activeDays'),
    durationS: sum('durationS'),
    distanceM: sum('distanceM'),
    elevationM: sum('elevationM'),
    energyKcal: sum('energyKcal'),
    effort: sum('effort'),
  };
}

/** Sports of the period, the previous period and the comparison periods, by time this period. */
export function sportsCompared(cur: DailyRow[], prev: DailyRow[] | null, earlier: DailyRow[][]): PeriodSport[] {
  const now = sportTotals(cur);
  const before = sportTotals(prev ?? []);
  const avg = new Map<string, SportTotals>();
  for (const rows of earlier)
    for (const [sport, t] of sportTotals(rows)) {
      const a = avg.get(sport) ?? zeroSport();
      a.count += t.count / earlier.length;
      a.durationS += t.durationS / earlier.length;
      a.distanceM += t.distanceM / earlier.length;
      a.elevationM += t.elevationM / earlier.length;
      avg.set(sport, a);
    }
  const sports = new Set([...now.keys(), ...before.keys(), ...avg.keys()]);
  return [...sports]
    .map((sport) => ({
      sport,
      ...(now.get(sport) ?? zeroSport()),
      previous: before.get(sport) ?? zeroSport(),
      average: avg.get(sport) ?? zeroSport(),
    }))
    .sort(
      (a, b) =>
        b.durationS - a.durationS ||
        b.count - a.count ||
        b.previous.durationS - a.previous.durationS ||
        b.average.durationS - a.average.durationS ||
        a.sport.localeCompare(b.sport),
    );
}

const periodWorkout = (w: DetailedWorkout): PeriodWorkout => ({
  ...workoutRef(w),
  elevationLossM: w.elevation_loss_m,
  movingS: w.moving_s,
  avgSpeed: w.avg_speed,
  avgHr: w.avg_hr,
  effort: w.effort,
  notes: w.notes?.trim() || null,
});

/** Every day of [from, to] with its activities. */
function daysWithWorkouts(workouts: DetailedWorkout[], from: string, to: string): PeriodDay[] {
  const byDay = new Map<string, PeriodWorkout[]>();
  for (const w of workouts) {
    const day = localDay(w.start_ts, w.tz_min);
    byDay.set(day, [...(byDay.get(day) ?? []), periodWorkout(w)]);
  }
  const out: PeriodDay[] = [];
  for (let d = from; d <= to; d = plusDays(d, 1)) out.push({ day: d, workouts: byDay.get(d) ?? [] });
  return out;
}

/**
 * Explorer tiles at zoom `z` first visited during the days from `from` on: tiles of the given activities that no
 * visible activity of an earlier day touched. Reads the tiles the maps feature derives (maps_workout_tiles), the way
 * the year in review reads the sleep nights of the health feature.
 */
function newExplorerTiles(db: Db, athleteId: number, ids: number[], from: string, z: 14 | 17): number {
  if (!ids.length) return 0;
  return get<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM (
       SELECT DISTINCT t.x, t.y FROM maps_workout_tiles t
       WHERE t.athlete_id = ? AND t.z = ? AND t.workout_id IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (
           SELECT 1 FROM maps_workout_tiles o JOIN workouts w ON w.id = o.workout_id
           WHERE o.athlete_id = t.athlete_id AND o.z = t.z AND o.x = t.x AND o.y = t.y
             AND w.hidden = 0 AND w.duplicate_of IS NULL AND w.start_ts < ?
             AND date(w.start_ts + w.tz_min * 60, 'unixepoch') < ?))`,
    [athleteId, z, JSON.stringify(ids), utcMidnight(from) + TZ_MARGIN_S, from],
  )!.n;
}

const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Fitness, fatigue and form at the end of the day before `start` and at the end of `end`: the model of Progress →
 * Fitness (relative effort per day of every sport, from the first active day on, days without activities = 0).
 */
export function fitnessChange(db: Db, athleteId: number, start: string, end: string): { start: FitnessPoint; end: FitnessPoint } | null {
  const rows = all<{ day: string; load: number | null }>(
    db,
    'SELECT day, SUM(effort) AS load FROM daily_activity WHERE athlete_id = ? AND day <= ? GROUP BY day ORDER BY day',
    [athleteId, end],
  );
  if (!rows.some((r) => (r.load ?? 0) > 0)) return null;
  const first = epoch(rows[0]!.day);
  const loads = new Array<number>(epoch(end) - first + 1).fill(0);
  for (const r of rows) loads[epoch(r.day) - first] = r.load ?? 0;
  const model = trainingLoad(loads);
  const at = (day: string): FitnessPoint => {
    const m = model[epoch(day) - first];
    return m ? { day, ctl: r1(m.ctl), atl: r1(m.atl), tsb: r1(m.tsb) } : { day, ctl: 0, atl: 0, tsb: 0 };
  };
  return { start: at(plusDays(start, -1)), end: at(end) };
}

/**
 * The goals a period answers: those of its own length (reached, checked off by hand, missed, or pending while the
 * period runs) and the daily goals (on how many of its days they were reached).
 */
function periodGoals(
  db: Db,
  athleteId: number,
  period: ReviewPeriod,
  r: Range,
  rows: DailyRow[],
  lastDay: string,
  complete: boolean,
): PeriodGoal[] {
  const checks = loadChecks(db, athleteId);
  return listGoals(db, athleteId)
    .filter((g) => g.period === period || g.period === 'day')
    .map((g) => {
      const marks = checks.get(g.id);
      if (g.period === 'day') {
        let days = 0;
        let value = 0;
        for (let d = r.start; d <= lastDay; d = plusDays(d, 1)) {
          days++;
          if (goalReached(g.metric, goalValue(rowsIn(rows, d, d), g.metric, g.sport), g.target) || isChecked(marks, d, d)) value++;
        }
        return { ...g, value, hit: days > 0 && value === days, manual: false, pending: !complete, days };
      }
      const value = goalValue(rowsIn(rows, r.start, r.end), g.metric, g.sport);
      const reached = goalReached(g.metric, value, g.target);
      const manual = !reached && isChecked(marks, r.start, r.end);
      return { ...g, value, hit: reached || manual, manual, pending: !reached && !manual && !complete, days: null };
    });
}

/**
 * The review of a week ('YYYY-Www') or month ('YYYY-MM'); without a key the latest finished one. A period that is still
 * running (or that the data does not reach the end of) is reviewed up to `asOf` and compared with the same leading days
 * of the earlier periods.
 */
export function periodReview(db: Db, athleteId: number, period: ReviewPeriod, key?: string, today?: string): PeriodReview {
  const weekStart = weekStartOfAthlete(db, athleteId);
  const days = resolveDays(db, athleteId, today);
  const firstDay = firstDataDay(db, athleteId);
  const k = key ?? latestReviewKey(period, days, weekStart);
  if (k === null) throw badRequest(`No ${period} ends before ${days.today}`);
  const range = reviewRange(period, k, weekStart);
  if (!range) throw badRequest(`Invalid ${period} key: ${k}`);
  if (range.start > days.asOf) throw notFound('Review');
  const complete = range.end <= days.asOf && range.end < days.today;
  const lastDay = complete ? range.end : minDay(range.end, days.asOf);
  const length = complete ? null : daysBetween(range.start, lastDay) + 1;
  const covered = (r: Range) => firstDay !== null && r.end >= firstDay;
  const earlierRanges: Range[] = [];
  for (let i = 1; i <= REVIEW_AVERAGE_PERIODS[period]; i++) {
    const r = reviewRange(period, shiftReviewKey(period, k, weekStart, -i) ?? '', weekStart);
    // the compared days (a running period: the same first days) must reach the first data day, or they compare nothing
    const compared = r && leadingDays(r, length);
    if (compared && covered(compared)) earlierRanges.push(compared);
  }
  // the periods before an uncovered one are not covered either: the first one is the previous period
  const prevRange = earlierRanges[0] ?? null;

  const rows = loadDaily(db, athleteId, earlierRanges.at(-1)?.start ?? range.start, lastDay);
  const cur = rowsIn(rows, range.start, lastDay);
  const prevRows = prevRange ? rowsIn(rows, prevRange.start, prevRange.end) : null;
  const earlierRows = earlierRanges.map((r) => rowsIn(rows, r.start, r.end));

  const workouts = loadWorkoutsByDay(db, athleteId, range.start, lastDay, true);
  const byId = new Map(workouts.map((w) => [w.id, w]));
  const pick = (w: DetailedWorkout | null) => (w ? workoutRef(w) : null);
  ensureAchievements(db, athleteId);

  const ids = workouts.map((w) => w.id);
  const prevKey = shiftReviewKey(period, k, weekStart, -1);
  const prevFull = prevKey ? reviewRange(period, prevKey, weekStart) : null;
  const nextKey = shiftReviewKey(period, k, weekStart, 1);
  const nextRange = nextKey ? reviewRange(period, nextKey, weekStart) : null;
  return {
    period,
    key: k,
    start: range.start,
    end: range.end,
    today: days.today,
    asOf: days.asOf,
    weekStart,
    firstDay,
    complete,
    previousKey: prevFull && covered(prevFull) ? prevKey : null,
    nextKey: nextRange && nextRange.start <= days.asOf ? nextKey : null,
    totals: totalsOf(cur),
    previous: prevRows ? totalsOf(prevRows) : null,
    average: meanTotals(earlierRows.map(totalsOf)),
    averagePeriods: earlierRows.length,
    bySport: sportsCompared(cur, prevRows, earlierRows),
    days: daysWithWorkouts(workouts, range.start, lastDay),
    biggest: pick(maxBy(workouts, (w) => w.effort) ?? maxBy(workouts, (w) => w.duration_s)),
    longest: pick(maxBy(workouts, (w) => w.distance_m)),
    longestTime: pick(maxBy(workouts, (w) => w.duration_s)),
    biggestClimb: pick(maxBy(workouts, (w) => w.elevation_gain_m)),
    efforts: efforts(db, athleteId, range.start, lastDay, byId).medals,
    trophies: readAchievements(db, athleteId, range.start, lastDay),
    ...(achievementsProvisional(db, athleteId) ? { provisional: true } : {}),
    explorerTiles: {
      tiles: newExplorerTiles(db, athleteId, ids, range.start, 14),
      squadratinhos: newExplorerTiles(db, athleteId, ids, range.start, 17),
    },
    goals: periodGoals(db, athleteId, period, range, cur, lastDay, complete),
    fitness: fitnessChange(db, athleteId, range.start, lastDay),
    rings: ringDays(db, athleteId, range.start, lastDay),
    health: healthSummary(
      db,
      athleteId,
      [range.start, lastDay],
      prevRange ? [prevRange.start, prevRange.end] : [range.start, plusDays(range.start, -1)],
    ),
  };
}
