/**
 * API contract for the "consistency" feature. Owned by the consistency feature module
 * (apps/server/src/features/consistency, apps/web/src/features/consistency).
 *
 * Every endpoint that depends on "today" accepts `?today=YYYY-MM-DD` (the browser's local day).
 * `asOf` is the day the numbers refer to: today, or the last day covered by the imported data when
 * the latest export is older (streaks and goals are judged "as of" that day).
 */
import type { Page, WorkoutSummary } from '../core';
import { sportInfo } from '../sports';

// ---------------------------------------------------------------------------
// Streaks & consistency score
// ---------------------------------------------------------------------------

export interface StreakInfo {
  /** Length of the streak that is still alive as of `asOf` (0 = none). */
  current: number;
  currentStart: string | null;
  longest: number;
  longestStart: string | null;
  longestEnd: string | null;
  /** The streak is alive through the previous day/week but `asOf` itself does not count yet. */
  pending: boolean;
}

export interface WeeklyStreakInfo extends StreakInfo {
  /** Active days so far in the week containing `asOf`. */
  thisWeek: number;
  /** Active days a week needs to count (≥ 1). */
  minPerWeek: number;
}

export interface RingStreaks {
  move: StreakInfo;
  exercise: StreakInfo;
  stand: StreakInfo;
  /** All three rings closed. */
  all: StreakInfo;
}

export interface StreakSummary {
  today: string;
  asOf: string;
  weekStart: 0 | 1;
  daily: StreakInfo;
  weekly: WeeklyStreakInfo;
  /** null when there is no Apple activity ring data. */
  rings: RingStreaks | null;
  /** The 14 days up to `asOf` (oldest first). */
  recent: { day: string; active: boolean }[];
}

export type ScoreBasis = 'days' | 'goals';

/** Per-athlete preferences of the consistency page (settings key `consistency.prefs`). */
export interface ConsistencyPrefs {
  /** A week counts when it has ≥ minActiveDays active days ('days') or meets every weekly goal ('goals'). */
  scoreBasis: ScoreBasis;
  minActiveDays: number;
}

export const DEFAULT_CONSISTENCY_PREFS: ConsistencyPrefs = { scoreBasis: 'days', minActiveDays: 3 };

export interface ScoreWeek {
  weekStart: string;
  activeDays: number;
  activities: number;
  durationS: number;
  met: boolean;
  /** The week containing `asOf` (not part of the score yet). */
  inProgress: boolean;
}

export interface ConsistencyScore {
  /** Basis actually used ('goals' falls back to 'days' without weekly goals). */
  basis: ScoreBasis;
  minActiveDays: number;
  /** Weekly goals that a week must all meet (basis 'goals'). */
  weeklyGoals: number;
  /** met / total, null before the first complete week with data. */
  score: number | null;
  met: number;
  /** Complete weeks in the 12-week window since the first data (≤ 12). */
  total: number;
  /** The last 12 complete weeks (oldest first) followed by the week in progress. */
  weeks: ScoreWeek[];
  /** Rolling 12-week score for each of the last 52 complete weeks (oldest first). */
  trend: { weekStart: string; score: number | null }[];
}

export interface ConsistencyOverview {
  today: string;
  asOf: string;
  weekStart: 0 | 1;
  /** First day with any activity or ring data. */
  firstDay: string | null;
  /** Years with data, ascending (always contains the year of `asOf`). */
  years: number[];
  streaks: StreakSummary;
  activeDays: {
    year: number;
    thisYear: number;
    /** Active days of the previous year up to the same date. */
    lastYearToDate: number;
    thisMonth: number;
    last30: number;
  };
  score: ConsistencyScore;
  prefs: ConsistencyPrefs;
}

// ---------------------------------------------------------------------------
// Calendar, day detail, punchcard
// ---------------------------------------------------------------------------

/** One local day: workout totals (hidden/duplicates excluded) + activity ring fractions (value / goal). */
export interface CalendarDay {
  day: string;
  count: number;
  durationS: number;
  distanceM: number;
  elevationM: number;
  effort: number;
  energyKcal: number;
  sports: string[];
  move: number | null;
  exercise: number | null;
  stand: number | null;
}

export interface CalendarResponse {
  from: string;
  to: string;
  years: number[];
  /** Only days with activities or ring data, ascending. */
  days: CalendarDay[];
}

export interface RingValues {
  moveKcal: number | null;
  moveGoalKcal: number | null;
  /** Move minutes (only when the Move ring is set to minutes, e.g. for kids / wheelchair users). */
  moveMin: number | null;
  moveGoalMin: number | null;
  exerciseMin: number | null;
  exerciseGoalMin: number | null;
  standHours: number | null;
  standGoalHours: number | null;
  /** Fractions value / goal (null without goal). */
  move: number | null;
  exercise: number | null;
  stand: number | null;
}

export interface DayHealth {
  steps: number | null;
  walkRunDistanceM: number | null;
  flights: number | null;
  activeEnergyKcal: number | null;
  exerciseMin: number | null;
  restingHr: number | null;
  /** Asleep minutes of the night that ended on this day (the sleep pages' night: one source, COROS included). */
  sleepMin: number | null;
}

export interface DayDetail {
  day: string;
  workouts: WorkoutSummary[];
  rings: RingValues | null;
  health: DayHealth;
}

export interface PunchcardCell {
  /** 0 = Sunday … 6 = Saturday (local time of the activity). */
  weekday: number;
  hour: number;
  count: number;
  durationS: number;
}

export interface PunchcardResponse {
  /** null = all time */
  year: number | null;
  total: number;
  cells: PunchcardCell[];
}

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------

export type GoalPeriod = 'day' | 'week' | 'month' | 'year';
/**
 * `longest`: the longest single activity of the period (e.g. "run a marathon this year"); `calories`: active energy
 * of the activities (kcal).
 */
export type GoalMetric = 'distance' | 'longest' | 'time' | 'elevation' | 'calories' | 'activities' | 'active_days';

export const GOAL_PERIODS: readonly GoalPeriod[] = ['day', 'week', 'month', 'year'];
export const GOAL_METRICS: readonly GoalMetric[] = [
  'distance',
  'longest',
  'time',
  'elevation',
  'calories',
  'activities',
  'active_days',
];

/** Sport groups whose activities climb (elevation goals make sense). */
const CLIMBING_GROUPS: ReadonlySet<string> = new Set(['foot', 'cycle', 'winter']);

/**
 * The measures a goal can have for a sport (null = all sports) and period: distance only where the sport records
 * one, elevation only where it climbs, and no "active days" for a single day (that is "1 activity").
 */
export function goalMetricsFor(sport: string | null, period: GoalPeriod): GoalMetric[] {
  const info = sport === null ? null : sportInfo(sport);
  const distance = info === null || info.distance;
  const climbs = info === null || (info.distance && CLIMBING_GROUPS.has(info.group));
  return GOAL_METRICS.filter((m) => {
    if (m === 'distance' || m === 'longest') return distance;
    if (m === 'elevation') return climbs;
    if (m === 'active_days') return period !== 'day';
    return true;
  });
}

/** Classic single-activity distances (m) for `longest` goals and trophies, by sport. */
export const LONGEST_PRESETS: Record<'run' | 'ride' | 'swim', { key: string; distanceM: number }[]> = {
  run: [
    { key: '5k', distanceM: 5000 },
    { key: '10k', distanceM: 10000 },
    { key: 'half', distanceM: 21097.5 },
    { key: 'marathon', distanceM: 42195 },
    { key: 'ultra50', distanceM: 50000 },
    { key: 'ultra100', distanceM: 100000 },
  ],
  ride: [
    { key: 'olympicBike', distanceM: 40000 },
    { key: 'halfIronmanBike', distanceM: 90000 },
    { key: 'century', distanceM: 100000 },
    { key: 'imperialCentury', distanceM: 160934.4 },
    { key: 'ironmanBike', distanceM: 180246 },
    { key: 'ride200', distanceM: 200000 },
  ],
  swim: [
    { key: 'olympicSwim', distanceM: 1500 },
    { key: 'halfIronmanSwim', distanceM: 1900 },
    { key: 'ironmanSwim', distanceM: 3800 },
    { key: 'swim5k', distanceM: 5000 },
    { key: 'swim10k', distanceM: 10000 },
  ],
};

/**
 * GPS/rounding tolerance of single-activity distances: an activity of at least this share of a distance counts
 * ("a 5K" = ≥ 4,975 m; 42,150 m earn the marathon trophy and reach a 42,195 m 'longest' goal). The server's
 * trophies, challenges and goals and the web's goal display use this one value.
 */
export const DISTANCE_TOLERANCE = 0.995;

/** Triathlon distances (m) per leg: swim, bike, run. */
export const TRIATHLON_DISTANCES: { key: 'olympicTri' | 'halfIronman' | 'ironman'; swim: number; ride: number; run: number }[] = [
  { key: 'olympicTri', swim: 1500, ride: 40000, run: 10000 },
  { key: 'halfIronman', swim: 1900, ride: 90000, run: 21097.5 },
  { key: 'ironman', swim: 3800, ride: 180246, run: 42195 },
];

/** Target in canonical units: distance/elevation m, time s, calories kcal, activities/active days count. */
export interface GoalInput {
  period: GoalPeriod;
  /** null = all sports */
  sport: string | null;
  metric: GoalMetric;
  target: number;
}

export interface Goal extends GoalInput {
  id: number;
  position: number;
  createdAt: number;
}

/** `open`: a daily or single-activity (`longest`) goal that is not reached yet — it has no linear pace to judge. */
export type GoalStatus = 'done' | 'on_track' | 'behind' | 'open';

export interface GoalPeriodProgress {
  start: string;
  end: string;
  value: number;
  target: number;
  /** value / target (may exceed 1). */
  fraction: number;
  /** Days of the period before `asOf`. */
  elapsedDays: number;
  totalDays: number;
  /** Value a linear pace would have reached by the start of `asOf`. */
  expected: number;
  /** Linear projection to the end of the period. */
  projected: number;
  status: GoalStatus;
  remaining: number;
  /** Days left including `asOf`. */
  remainingDays: number;
  /** remaining / remainingDays (null when done or no days left). */
  perDayNeeded: number | null;
  /** Checked off by hand (something was not tracked): the period counts as reached whatever `value` says. */
  checked: boolean;
}

export interface GoalPeriodResult {
  start: string;
  end: string;
  value: number;
  hit: boolean;
  /** Reached because it was checked off by hand, not by the tracked activities. */
  manual?: boolean;
  /** The imported data does not cover the whole period yet: neither reached nor missed. */
  pending?: boolean;
}

export interface GoalWithProgress extends Goal {
  current: GoalPeriodProgress;
  /** Completed periods since the first data, oldest first (≤ 14 days / 12 weeks / 12 months / 5 years). */
  history: GoalPeriodResult[];
  hitRate: number | null;
}

/** PUT /api/consistency/goals/:id/check: the period that was checked off (or unchecked). */
export interface GoalCheckResult {
  start: string;
  end: string;
  done: boolean;
}

export interface GoalSuggestion extends GoalInput {
  /** Average per period over the recent complete periods. */
  average: number;
  periods: number;
}

export interface GoalsResponse {
  today: string;
  asOf: string;
  weekStart: 0 | 1;
  goals: GoalWithProgress[];
  suggestions: GoalSuggestion[];
}

// ---------------------------------------------------------------------------
// Trophies & monthly challenges
// ---------------------------------------------------------------------------

export type AchievementTier = 'bronze' | 'silver' | 'gold';
export const ACHIEVEMENT_TIERS: readonly AchievementTier[] = ['bronze', 'silver', 'gold'];

export type AchievementGroup =
  | 'milestones'
  | 'distance'
  | 'longest'
  | 'climbing'
  | 'streaks'
  | 'habits'
  | 'rings'
  | 'challenges';

export const ACHIEVEMENT_GROUPS: readonly AchievementGroup[] = [
  'milestones',
  'distance',
  'longest',
  'climbing',
  'streaks',
  'habits',
  'rings',
  'challenges',
];

export type AchievementKind =
  | 'activities'
  | 'sport_distance'
  | 'longest'
  | 'elevation'
  | 'daily_streak'
  | 'weekly_streak'
  | 'early_bird'
  | 'night_owl'
  | 'weekend_warrior'
  | 'variety'
  | 'move_streak'
  | 'exercise_streak'
  | 'stand_streak'
  | 'perfect_week'
  | 'double_move'
  | 'challenges'
  /** Swim, bike and run legs of a triathlon distance on one day (threshold = total distance). */
  | 'triathlon';

export interface AchievementWorkout {
  id: number;
  name: string;
  sport: string;
  startTs: number;
  tzMin: number;
}

export interface Achievement {
  key: string;
  group: AchievementGroup;
  kind: AchievementKind;
  tier: AchievementTier;
  sport: string | null;
  /** Threshold in the kind's unit: m (distance, elevation), count, days or weeks. */
  threshold: number;
  /** Special name for well-known thresholds ('marathon', 'everest', …), else null. */
  name: string | null;
  /** Current value towards the threshold (best/cumulative so far). */
  progress: number;
  earned: boolean;
  earnedDay: string | null;
  /**
   * Activity that earned it: for streaks the first activity of the day (or week) that completed them; null for ring
   * achievements and when no single activity applies.
   */
  workout: AchievementWorkout | null;
  /** Earned since the last few imports (within 14 days of being detected). */
  isNew: boolean;
}

export type ChallengeKey = 'run50' | 'run100' | 'ride200' | 'climb1000' | 'activities10' | 'runs5k' | 'active20';
export type ChallengeMetric = 'distance' | 'elevation' | 'activities' | 'runs5k' | 'active_days';

export interface ChallengeDef {
  key: ChallengeKey;
  metric: ChallengeMetric;
  sport: string | null;
  /** m for distance/elevation, count otherwise. */
  target: number;
}

export interface ChallengeProgress {
  key: ChallengeKey;
  value: number;
  target: number;
  completedDay: string | null;
}

export interface ChallengeMonth {
  /** 'YYYY-MM' */
  month: string;
  items: ChallengeProgress[];
  completed: number;
}

export interface TrophiesResponse {
  today: string;
  asOf: string;
  achievements: Achievement[];
  summary: {
    earned: number;
    total: number;
    tiers: Record<AchievementTier, { earned: number; total: number }>;
  };
  challenges: {
    defs: ChallengeDef[];
    /** The month containing `asOf`. */
    current: ChallengeMonth & { daysLeft: number; totalDays: number };
    /** Earlier months since the first activity, newest first. */
    history: ChallengeMonth[];
    /** All completed challenges ever. */
    completedTotal: number;
  };
  /**
   * The trophies are provisional: workouts wait for the recompute after an update, and every read computes them again
   * from the values so far (a view of them loads again each time it is opened). Absent otherwise.
   */
  provisional?: boolean;
}

/**
 * What one entry of a trophy's list stands for: an activity, a triathlon day (with its legs), a day, a week, a weekend
 * (Saturday and Sunday) or a completed monthly challenge.
 */
export type TrophyEntryUnit = 'activity' | 'tri_day' | 'day' | 'week' | 'weekend' | 'challenge';

/**
 * Which entries a trophy's list holds:
 * - `counted`: everything that adds to the progress (count and sum kinds), in order, with the running total;
 * - `qualifying`: the activities or triathlon days that reach the distance (the first one earned the trophy);
 * - `best`: none does yet — the best attempt so far (the progress);
 * - `earned_run`: the streak (days or weeks in a row) that earned a streak trophy;
 * - `best_run`: not earned yet — the longest streak so far (the progress; the latest of equally long ones).
 */
export type TrophyListBasis = 'counted' | 'qualifying' | 'best' | 'earned_run' | 'best_run';

/** An activity in a trophy's list. */
export interface TrophyActivity extends AchievementWorkout {
  distanceM: number | null;
  elevationGainM: number | null;
  /** The leg of a multisport workout whose distance counts (swim, bike or run of a triathlon): its sport and distance. */
  leg: { sport: string; distanceM: number } | null;
}

/** One entry of what counts for a trophy. */
export interface TrophyEntry {
  /** Local day of the activity or streak day, first day of the week or weekend, day a challenge was completed. */
  day: string;
  /** Last day of a week or weekend (else `day`). */
  endDay: string;
  /**
   * What makes it count, in the kind's unit: m for distances (a triathlon day: what its legs cover, each up to the
   * leg's distance) and climbing, the share of the goal for ring days (1 = closed); null where the entry itself counts.
   */
  value: number | null;
  /** Running total up to this entry: the count or sum (m), the day or week of a streak; null for single efforts. */
  total: number | null;
  /** The entry with which the trophy was earned. */
  earning: boolean;
  /**
   * The activity (activity kinds), the legs of a triathlon day, every activity of a streak day, week or weekend; empty
   * for ring days, perfect weeks and challenges.
   */
  activities: TrophyActivity[];
  /** The challenge completed (kind `challenges`). */
  challenge: ChallengeDef | null;
}

/**
 * GET /api/consistency/trophies/:key?limit=&offset= — a trophy and what counts for it, built from the same rules as
 * the trophy (hidden and duplicate activities never count). Entries oldest first, paged (default 50).
 */
export interface TrophyDetail extends Page<TrophyEntry> {
  achievement: Achievement;
  unit: TrophyEntryUnit;
  basis: TrophyListBasis;
  /** Streak kinds: the run listed (`length` days or weeks). */
  run: { start: string; end: string; length: number } | null;
  /** Position of the entry that earned the trophy in the whole list (null: not earned). */
  earningIndex: number | null;
  /**
   * The list as computed (a hash of the trophy's result and every entry, not of the activities' names and figures):
   * every page of one list carries the same, so pages loaded before and after a change of the history differ.
   */
  fingerprint: string;
  /** Computed while the trophies are provisional (TrophiesResponse.provisional). Absent otherwise. */
  provisional?: boolean;
}

// ---------------------------------------------------------------------------
// Year in review
// ---------------------------------------------------------------------------

export interface YearTotals {
  activities: number;
  activeDays: number;
  durationS: number;
  distanceM: number;
  elevationM: number;
  energyKcal: number;
  effort: number;
}

export interface YearWorkoutRef {
  id: number;
  name: string;
  sport: string;
  startTs: number;
  tzMin: number;
  durationS: number;
  distanceM: number | null;
  elevationGainM: number | null;
}

export interface YearSport {
  sport: string;
  count: number;
  durationS: number;
  distanceM: number;
  elevationM: number;
}

export interface YearMonth {
  /** 'YYYY-MM' */
  month: string;
  count: number;
  durationS: number;
  distanceM: number;
  elevationM: number;
  activeDays: number;
}

export interface YearEffort {
  sport: string;
  effort: string;
  distanceM: number;
  elapsedS: number;
  /** All-time best before this year (null = first time this distance was covered). */
  previousBestS: number | null;
  /** How often the all-time best was improved during the year. */
  improvements: number;
  workout: YearWorkoutRef;
}

export interface YearStreak {
  length: number;
  start: string;
  end: string;
}

export interface YearHealthValue {
  value: number | null;
  prev: number | null;
}

export interface YearHealth {
  restingHr: YearHealthValue;
  hrv: YearHealthValue;
  vo2max: YearHealthValue;
  stepsPerDay: YearHealthValue;
  stepsTotal: number | null;
  bestStepsDay: { day: string; value: number } | null;
  /** Mean asleep minutes per night (nights of more than an hour, by wake-up day). */
  sleepPerNightMin: YearHealthValue;
  activeEnergyKcal: YearHealthValue;
  flights: YearHealthValue;
  weightStart: number | null;
  weightEnd: number | null;
}

export interface YearReview {
  year: number;
  years: number[];
  today: string;
  asOf: string;
  /** First day with any data (a previous year may only be partially covered). */
  firstDay: string | null;
  /** False while the year is still running (comparisons use the previous year up to the same date). */
  complete: boolean;
  totals: YearTotals;
  /** Previous year (to the same date while this year is incomplete); null without data. */
  previous: YearTotals | null;
  bySport: YearSport[];
  months: YearMonth[];
  topMonth: YearMonth | null;
  longest: YearWorkoutRef | null;
  longestTime: YearWorkoutRef | null;
  biggestClimb: YearWorkoutRef | null;
  first: YearWorkoutRef | null;
  /** The year's best time for the headline distances. */
  fastest: YearEffort[];
  /** All-time bests set during the year (final best of the year per distance). */
  prs: YearEffort[];
  /** Activities per local weekday (0 = Sunday) and hour of day. */
  weekdays: number[];
  hours: number[];
  streaks: { daily: YearStreak | null; weekly: YearStreak | null };
  rings: { days: number; move: number; exercise: number; stand: number; all: number } | null;
  trophies: Achievement[];
  /** `trophies` are provisional (TrophiesResponse.provisional). Absent otherwise. */
  provisional?: boolean;
  health: YearHealth;
}

// ---------------------------------------------------------------------------
// Week and month in review
// ---------------------------------------------------------------------------

export type ReviewPeriod = 'week' | 'month';
export const REVIEW_PERIODS: readonly ReviewPeriod[] = ['week', 'month'];

/** A review compares the period with the average of this many periods before it (4 weeks, 3 months). */
export const REVIEW_AVERAGE_PERIODS: Record<ReviewPeriod, number> = { week: 4, month: 3 };

export const WEEK_KEY_RE = /^(\d{4})-W(\d{2})$/;
export const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

const DAY_MS = 86_400_000;

/** Epoch day of 'YYYY-MM-DD' (UTC calendar arithmetic; setUTCFullYear also takes years below 100 literally). */
function epochDayOf(day: string): number {
  const d = new Date(0);
  d.setUTCFullYear(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  return Math.round(d.getTime() / DAY_MS);
}

const dayOfEpoch = (e: number): string => new Date(e * DAY_MS).toISOString().slice(0, 10);

/** 0 = Sunday … 6 = Saturday (1970-01-01 was a Thursday). */
const weekdayOfEpoch = (e: number): number => (((e + 4) % 7) + 7) % 7;

/** Years a review key may name (like the year in review). */
const reviewYearOk = (y: string): boolean => Number(y) >= 1970 && Number(y) <= 2200;

/**
 * Key of the review period that contains `day`: 'YYYY-MM' for a month; 'YYYY-Www' for a week that starts on the
 * athlete's `weekStart`, numbered like ISO 8601 — a week belongs to the year of its fourth day (for Monday weeks their
 * Thursday, so these are exactly the ISO week numbers) and week 1 is the first week whose fourth day is in January.
 */
export function reviewKeyOf(period: ReviewPeriod, day: string, weekStart: 0 | 1): string {
  if (period === 'month') return day.slice(0, 7);
  const e = epochDayOf(day);
  const mid = e - ((weekdayOfEpoch(e) - weekStart + 7) % 7) + 3;
  const year = dayOfEpoch(mid).slice(0, 4);
  const week = Math.floor((mid - epochDayOf(`${year}-01-01`)) / 7) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** First and last day of a review period; null for a key that names none (e.g. week 53 of a year with 52). */
export function reviewRange(period: ReviewPeriod, key: string, weekStart: 0 | 1): { start: string; end: string } | null {
  if (period === 'month') {
    const m = MONTH_KEY_RE.exec(key);
    if (!m || !reviewYearOk(m[1]!)) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const next = mo === 12 ? `${y + 1}-01-01` : `${m[1]}-${String(mo + 1).padStart(2, '0')}-01`;
    return { start: `${key}-01`, end: dayOfEpoch(epochDayOf(next) - 1) };
  }
  const m = WEEK_KEY_RE.exec(key);
  if (!m || !reviewYearOk(m[1]!) || Number(m[2]) < 1) return null;
  const jan1 = epochDayOf(`${m[1]}-01-01`);
  // the fourth day of week 1: the first day of January that is the fourth day of a week
  const mid = jan1 + ((weekStart + 3 - weekdayOfEpoch(jan1) + 7) % 7) + 7 * (Number(m[2]) - 1);
  if (dayOfEpoch(mid).slice(0, 4) !== m[1]) return null;
  return { start: dayOfEpoch(mid - 3), end: dayOfEpoch(mid + 3) };
}

/** Key of the period `n` periods after `key` (before it when negative); null when `key` names no period. */
export function shiftReviewKey(period: ReviewPeriod, key: string, weekStart: 0 | 1, n: number): string | null {
  const r = reviewRange(period, key, weekStart);
  if (!r) return null;
  if (period === 'week') return reviewKeyOf('week', dayOfEpoch(epochDayOf(r.start) + 7 * n), weekStart);
  const months = Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1 + n;
  return `${String(Math.floor(months / 12)).padStart(4, '0')}-${String((months % 12) + 1).padStart(2, '0')}`;
}

/** Workout totals of one sport (a YearSport without its key). */
export type SportTotals = Omit<YearSport, 'sport'>;

export interface PeriodSport extends YearSport {
  /** The same sport in the previous period (zeros when it was not done then). */
  previous: SportTotals;
  /** Mean per period over the comparison periods (`averagePeriods`; zeros without them). */
  average: SportTotals;
}

/** An activity of a reviewed day: the year review's reference plus what a coach reads. */
export interface PeriodWorkout extends YearWorkoutRef {
  /** Elevation loss (m): the descent a lift-served sport (SportInfo.lifts) shows instead of the gain. */
  elevationLossM: number | null;
  movingS: number | null;
  avgSpeed: number | null;
  avgHr: number | null;
  effort: number | null;
  /** The athlete's own notes. */
  notes: string | null;
}

export interface PeriodDay {
  day: string;
  /** Visible activities of the day, by start. */
  workouts: PeriodWorkout[];
}

/** The period's best effort over a distance when it was one of the three best ever at the time it was set. */
export interface PeriodEffort extends YearEffort {
  /** 1 = a new all-time best (personal record), 2 / 3 = the second / third best at the time. */
  rank: 1 | 2 | 3;
}

export interface PeriodGoal extends Goal {
  /** The goal's value over the period; for a daily goal the number of days it was reached. */
  value: number;
  /** Reached (by the activities or checked off by hand); a daily goal on every day the data covers. */
  hit: boolean;
  /** Reached because it was checked off by hand. */
  manual: boolean;
  /** The data does not cover the whole period yet: neither reached nor missed. */
  pending: boolean;
  /** Daily goals: the days of the period the data covers (`value` of them reached); null for other goals. */
  days: number | null;
}

/** Training load at the end of a day (the Progress → Fitness model of the relative effort). */
export interface FitnessPoint {
  day: string;
  /** Fitness: chronic training load (42-day average). */
  ctl: number;
  /** Fatigue: acute training load (7-day average). */
  atl: number;
  /** Form = fitness − fatigue. */
  tsb: number;
}

export interface RingDays {
  /** Days with ring data. */
  days: number;
  move: number;
  exercise: number;
  stand: number;
  /** All three rings closed. */
  all: number;
}

/**
 * GET /api/consistency/review?period=week|month&key=…&today=… — a finished week or month at a glance (without `key`:
 * the latest finished one; the period still running is reviewed "so far").
 */
export interface PeriodReview {
  period: ReviewPeriod;
  /** 'YYYY-Www' (weeks of the athlete's week start, see reviewKeyOf) or 'YYYY-MM'. */
  key: string;
  start: string;
  end: string;
  today: string;
  asOf: string;
  weekStart: 0 | 1;
  /** First day with any data. */
  firstDay: string | null;
  /**
   * False while the period is still running or the data does not reach its end: the numbers go up to `asOf` and are
   * compared with the earlier periods up to the same day of the period.
   */
  complete: boolean;
  /** The period before (null before the first data) and after (null when it has not started by `asOf`). */
  previousKey: string | null;
  nextKey: string | null;
  totals: YearTotals;
  /** The previous period (while this one runs: its same first days); null when the data starts later. */
  previous: YearTotals | null;
  /**
   * Mean per period over the 4 weeks / 3 months before (only periods the data covers: while this one runs, whose same
   * first days reach the first data day); null without them.
   */
  average: YearTotals | null;
  averagePeriods: number;
  /** Sports of the period, the previous period and the average, by time this period. */
  bySport: PeriodSport[];
  /** Every day of the period up to `asOf`. */
  days: PeriodDay[];
  /** The hardest activity (highest relative effort; the longest one without effort values). */
  biggest: YearWorkoutRef | null;
  longest: YearWorkoutRef | null;
  longestTime: YearWorkoutRef | null;
  biggestClimb: YearWorkoutRef | null;
  /** Personal records and medals of the period's best efforts (rank at the time), best rank first. */
  efforts: PeriodEffort[];
  trophies: Achievement[];
  /** `trophies` are provisional (TrophiesResponse.provisional). Absent otherwise. */
  provisional?: boolean;
  /** Explorer tiles (zoom 14) and squadratinhos (zoom 17) visited for the first time. */
  explorerTiles: { tiles: number; squadratinhos: number };
  /** Goals of the period's length and daily goals, in the athlete's order. */
  goals: PeriodGoal[];
  /** Fitness and form at the end of the day before the period and at its end (or `asOf`); null without any load. */
  fitness: { start: FitnessPoint; end: FitnessPoint } | null;
  rings: RingDays | null;
  /** Averages of the period (sleep, resting heart rate, HRV …) and of the previous period (`prev`). */
  health: YearHealth;
}
