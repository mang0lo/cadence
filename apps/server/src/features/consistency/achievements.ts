/**
 * Trophy catalog and rules (pure, unit-tested). The catalog depends on the athlete's sports (distance
 * ladders only for sports they do) and on whether activity ring data exists. Evaluation replays the
 * whole history in order, so earned dates and activities are deterministic. What counts for a trophy (its list on the
 * trophy page, contributionsOf) is read from the same facts and rules as its evaluation.
 */
import {
  DISTANCE_TOLERANCE,
  TRIATHLON_DISTANCES,
  sportInfo,
  type AchievementGroup,
  type AchievementKind,
  type AchievementTier,
  type TrophyEntryUnit,
  type TrophyListBasis,
} from '@cadence/shared';
import { epoch, fromEpoch, plusDays, weekdayOfEpoch, weekStartEpoch } from './days';
import { dayRuns, weekRuns, type Run } from './streaks';

export interface AchievementDef {
  key: string;
  group: AchievementGroup;
  kind: AchievementKind;
  tier: AchievementTier;
  sport: string | null;
  threshold: number;
  name: string | null;
}

/**
 * Bump when rules or the catalog change: stored results are then recomputed on the next read.
 * 3: a triathlon day is earned with the first of the day's longest swim, ride and run (was the day's first swim, ride
 *    or run, also a warm-up before).
 */
export const ACHIEVEMENTS_VERSION = 3;

type Step = [threshold: number, tier: AchievementTier, name?: string];

const b = 'bronze';
const s = 'silver';
const g = 'gold';

const ACTIVITY_COUNTS: Step[] = [
  [1, b, 'firstActivity'],
  [10, b],
  [25, b],
  [50, s],
  [100, s],
  [250, s],
  [500, g],
  [1000, g],
  [2000, g],
  [5000, g],
];
const KM = 1000;
const SPORT_DISTANCE: Record<string, Step[]> = {
  default: [[100 * KM, b], [500 * KM, b], [1000 * KM, s], [5000 * KM, g], [10000 * KM, g], [25000 * KM, g], [50000 * KM, g]],
  swim: [[10 * KM, b], [50 * KM, b], [100 * KM, s], [250 * KM, g], [500 * KM, g], [1000 * KM, g]],
};
const LONGEST: Record<string, Step[]> = {
  run: [
    [5000, b, 'first5k'],
    [10000, b, 'first10k'],
    [21097.5, s, 'half'],
    [30000, s],
    [42195, g, 'marathon'],
    [50000, g, 'ultra'],
    [100000, g, 'ultra100'],
  ],
  ride: [
    [25000, b],
    [40000, b, 'olympicBike'],
    [50000, b],
    [90000, s, 'halfIronmanBike'],
    [100000, s, 'century'],
    [160934.4, g, 'imperialCentury'],
    [180246, g, 'ironmanBike'],
    [200000, g],
    [300000, g],
  ],
  swim: [
    [1000, b],
    [1500, b, 'olympicSwim'],
    [1900, s, 'halfIronmanSwim'],
    [2000, s],
    [3800, g, 'ironmanSwim'],
    [5000, g],
    [10000, g],
  ],
};
const ELEVATION: Step[] = [
  [1000, b],
  [3798, b, 'grossglockner'],
  [4806, s, 'montBlanc'],
  [8848, s, 'everest'],
  [25000, g],
  [50000, g],
  [100000, g, 'karman'],
  [250000, g],
  [500000, g],
];
/** Swim + bike + run of a triathlon distance on one day; threshold = the total distance. */
const TRIATHLON: Step[] = TRIATHLON_DISTANCES.map((d, i): Step => [d.swim + d.ride + d.run, i === 0 ? b : i === 1 ? s : g, d.key]);
const DAY_STREAKS: Step[] = [[7, b], [30, s], [100, g], [365, g], [500, g], [1000, g]];
const WEEK_STREAKS: Step[] = [[4, b], [12, s], [26, g], [52, g], [104, g], [260, g]];
const HABIT_COUNTS: Step[] = [[1, b], [10, s], [50, g]];
const WEEKENDS: Step[] = [[4, b], [12, s], [26, g]];
const VARIETY: Step[] = [[3, b], [5, s], [8, g]];
const RING_STREAKS: Step[] = [[7, b], [30, s], [100, g], [365, g], [500, g], [1000, g]];
const PERFECT_WEEKS: Step[] = [[1, b], [10, s], [52, g]];
const DOUBLE_MOVE: Step[] = [[1, b], [25, s], [100, g]];
const CHALLENGE_COUNTS: Step[] = [[1, b], [10, s], [25, g], [50, g]];

function ladder(group: AchievementGroup, kind: AchievementKind, steps: Step[], sport: string | null = null): AchievementDef[] {
  return steps.map(([threshold, tier, name]) => ({
    key: `${kind}${sport ? `.${sport}` : ''}.${threshold}`,
    group,
    kind,
    tier,
    sport,
    threshold,
    name: name ?? null,
  }));
}

/** The athlete's catalog: distance ladders for every distance sport they did, rings only with ring data. */
export function buildCatalog(o: { sports: string[]; hasRings: boolean }): AchievementDef[] {
  const sports = [...new Set(o.sports)].sort();
  const distanceSports = sports.filter((sp) => sportInfo(sp).distance && sp !== 'multisport');
  return [
    ...ladder('milestones', 'activities', ACTIVITY_COUNTS),
    ...ladder('habits', 'variety', VARIETY),
    ...distanceSports.flatMap((sp) => ladder('distance', 'sport_distance', SPORT_DISTANCE[sp] ?? SPORT_DISTANCE.default!, sp)),
    ...Object.keys(LONGEST)
      .filter((sp) => sports.includes(sp) || sports.includes('multisport'))
      .flatMap((sp) => ladder('longest', 'longest', LONGEST[sp]!, sp)),
    // triathlons only for athletes who swim, ride and run (or record multisport)
    ...(['swim', 'ride', 'run'].every((sp) => sports.includes(sp)) || sports.includes('multisport')
      ? ladder('longest', 'triathlon', TRIATHLON)
      : []),
    ...ladder('climbing', 'elevation', ELEVATION),
    ...ladder('streaks', 'daily_streak', DAY_STREAKS),
    ...ladder('streaks', 'weekly_streak', WEEK_STREAKS),
    ...ladder('habits', 'early_bird', HABIT_COUNTS),
    ...ladder('habits', 'night_owl', HABIT_COUNTS),
    ...ladder('habits', 'weekend_warrior', WEEKENDS),
    ...(o.hasRings
      ? [
          ...ladder('rings', 'move_streak', RING_STREAKS),
          ...ladder('rings', 'exercise_streak', RING_STREAKS),
          ...ladder('rings', 'stand_streak', RING_STREAKS),
          ...ladder('rings', 'perfect_week', PERFECT_WEEKS),
          ...ladder('rings', 'double_move', DOUBLE_MOVE),
        ]
      : []),
    ...ladder('challenges', 'challenges', CHALLENGE_COUNTS),
  ];
}

export interface EvalWorkout {
  id: number;
  sport: string;
  startTs: number;
  /** Local day / weekday (0 = Sunday) / hour at the start. */
  day: string;
  weekday: number;
  hour: number;
  distanceM: number;
  elevationM: number;
}

export interface EvalRingDay {
  day: string;
  /** value / goal fractions */
  move: number | null;
  exercise: number | null;
  stand: number | null;
}

/** A monthly challenge completed on `day` (`key`: which one, null when unknown). */
export interface EvalChallenge {
  day: string;
  key: string | null;
}

export interface EvalInput {
  /** Visible workouts sorted by start. */
  workouts: EvalWorkout[];
  /**
   * Legs of multisport workouts (swim / bike / run of a triathlon) with the id of their workout: they count for the
   * single-activity distances and triathlons, never as activities of their own.
   */
  legs?: EvalWorkout[];
  rings: EvalRingDay[];
  weekStart: 0 | 1;
  /** Monthly challenges completed: their days, or their days with the challenge (any order). */
  challengeDays: (string | EvalChallenge)[];
}

export interface EvalResult {
  key: string;
  progress: number;
  earnedDay: string | null;
  workoutId: number | null;
}

/** An activity of a list entry; `leg`: the leg of a multisport workout whose distance counts. */
export interface EntryWorkout {
  id: number;
  leg: { sport: string; distanceM: number } | null;
}

/** One entry of what counts for a trophy: TrophyEntry of the API with the ids of its activities. */
export interface ContributionEntry {
  day: string;
  endDay: string;
  value: number | null;
  total: number | null;
  earning: boolean;
  workouts: EntryWorkout[];
  challenge: string | null;
}

/** What counts for one trophy (see TrophyListBasis), entries in the order they happened. */
export interface Contributions {
  unit: TrophyEntryUnit;
  basis: TrophyListBasis;
  entries: ContributionEntry[];
  /** Streak kinds: the run of days or weeks listed (a weekly run ends on its last active day). */
  run: Run | null;
}

type Entry = Omit<ContributionEntry, 'total' | 'earning'>;

interface Point {
  /** Running count or sum; for best efforts the distance itself. */
  value: number;
  day: string;
  workoutId: number | null;
  /** What the point adds to the trophy's list. */
  entry: Entry;
  /** The workout or multisport leg counted. */
  src?: EvalWorkout;
}

const EPS = 1e-6;
const reaches = (value: number, threshold: number): boolean => value >= threshold - EPS;

/** First point at which the running value reached the threshold. */
function crossing(points: Point[], threshold: number): Point | null {
  for (const p of points) if (reaches(p.value, threshold)) return p;
  return null;
}

const maxOf = (points: Point[]) => (points.length ? points[points.length - 1]!.value : 0);
const longestOf = (runs: Run[]) => runs.reduce((m, r) => Math.max(m, r.length), 0);

/**
 * The run a streak trophy is about: the first one that reached the threshold earned it; until one does, the longest
 * so far (the latest of equally long ones) sets the progress.
 */
function streakRun(runs: Run[], threshold: number): { run: Run | null; earned: boolean } {
  const first = runs.find((r) => r.length >= threshold);
  if (first) return { run: first, earned: true };
  let best: Run | null = null;
  for (const r of runs) if (!best || r.length >= best.length) best = r;
  return { run: best, earned: false };
}

export const closed = (f: number | null | undefined): boolean => f !== null && f !== undefined && f >= 1 - EPS;
export const isEarlyBird = (hour: number): boolean => hour >= 4 && hour < 7;
export const isNightOwl = (hour: number): boolean => hour >= 21 || hour < 4;

type TriSport = 'swim' | 'ride' | 'run';
const TRI_SPORTS: TriSport[] = ['swim', 'ride', 'run'];
const isTriSport = (s: string): s is TriSport => s === 'swim' || s === 'ride' || s === 'run';
/** The longest swim, ride and run of a local day (`i`: position among the single efforts in order). */
type TriDay = Partial<Record<TriSport, { w: EvalWorkout; i: number }>>;
type Triathlon = (typeof TRIATHLON_DISTANCES)[number];

const legM = (d: TriDay, sp: TriSport): number => d[sp]?.w.distanceM ?? 0;
/** Distance of a triathlon covered on a day: every leg counts up to its full distance. */
const triCovered = (d: TriDay, t: Triathlon): number => TRI_SPORTS.reduce((s, sp) => s + Math.min(legM(d, sp), t[sp]), 0);
const triReached = (d: TriDay, t: Triathlon): boolean => TRI_SPORTS.every((sp) => legM(d, sp) >= t[sp] * DISTANCE_TOLERANCE);
/** The legs of a triathlon day in the order they were done. */
const triLegs = (d: TriDay) => TRI_SPORTS.flatMap((sp) => d[sp] ?? []).sort((a, b) => a.i - b.i);

/** What the rules of every kind read, computed once per history: the evaluation and the lists share it. */
function prepare(input: EvalInput) {
  const ws = input.workouts;
  const legSet = new Set(input.legs ?? []);
  const entryWorkout = (w: EvalWorkout): EntryWorkout => ({
    id: w.id,
    leg: legSet.has(w) ? { sport: w.sport, distanceM: w.distanceM } : null,
  });
  const workoutEntry = (w: EvalWorkout, value: number | null = null): Entry => ({
    day: w.day,
    endDay: w.day,
    value,
    workouts: [entryWorkout(w)],
    challenge: null,
  });
  const firstWorkoutOn = new Map<string, number>();
  const byDay = new Map<string, EvalWorkout[]>();
  for (const w of ws) {
    if (!firstWorkoutOn.has(w.day)) firstWorkoutOn.set(w.day, w.id);
    const list = byDay.get(w.day);
    if (list) list.push(w);
    else byDay.set(w.day, [w]);
  }
  /** Every activity of the local days from `from` to `to`, in order. */
  const workoutsBetween = (from: string, to: string): EntryWorkout[] => {
    const out: EntryWorkout[] = [];
    for (let e = epoch(from); e <= epoch(to); e++) for (const w of byDay.get(fromEpoch(e)) ?? []) out.push(entryWorkout(w));
    return out;
  };

  // running counts / sums over workouts
  const counting = (
    pred: (w: EvalWorkout) => boolean,
    amount: (w: EvalWorkout) => number = () => 1,
    shown: (w: EvalWorkout) => number | null = () => null,
  ): Point[] => {
    const out: Point[] = [];
    let v = 0;
    for (const w of ws) {
      if (!pred(w)) continue;
      v += amount(w);
      out.push({ value: v, day: w.day, workoutId: w.id, entry: workoutEntry(w, shown(w)), src: w });
    }
    return out;
  };

  const activities = counting(() => true);
  const elevation = counting(
    (w) => w.elevationM > 0,
    (w) => w.elevationM,
    (w) => w.elevationM,
  );
  const early = counting((w) => isEarlyBird(w.hour));
  const night = counting((w) => isNightOwl(w.hour));
  const seenSports = new Set<string>();
  const variety = counting((w) => {
    if (w.sport === 'transition' || seenSports.has(w.sport)) return false;
    seenSports.add(w.sport);
    return true;
  });

  const activeDays = [...firstWorkoutOn.keys()];
  const activeSet = new Set(activeDays);
  const dRuns = dayRuns(activeDays);
  const wRuns = weekRuns(activeDays, input.weekStart, 1);

  // weekends with activity on Saturday and Sunday (independent of the week start setting)
  const weekends: Point[] = [];
  for (const d of [...activeSet].sort()) {
    const e = epoch(d);
    if (weekdayOfEpoch(e) !== 0) continue; // Sunday
    const saturday = fromEpoch(e - 1);
    if (activeSet.has(saturday))
      weekends.push({
        value: weekends.length + 1,
        day: d,
        workoutId: firstWorkoutOn.get(d) ?? null,
        entry: { day: saturday, endDay: d, value: null, workouts: workoutsBetween(saturday, d), challenge: null },
      });
  }

  // rings
  const rings = [...input.rings].sort((a, b) => (a.day < b.day ? -1 : 1));
  const ringOn = new Map(rings.map((r) => [r.day, r]));
  const ringDays = (pick: (r: EvalRingDay) => number | null) => rings.filter((r) => closed(pick(r))).map((r) => r.day);
  const ringRuns = {
    move: dayRuns(ringDays((r) => r.move)),
    exercise: dayRuns(ringDays((r) => r.exercise)),
    stand: dayRuns(ringDays((r) => r.stand)),
  };
  const perfectDays = new Set(rings.filter((r) => closed(r.move) && closed(r.exercise) && closed(r.stand)).map((r) => r.day));
  const perfectWeeks: Point[] = [];
  {
    const weeks = new Map<number, number>();
    for (const d of perfectDays) {
      const w = weekStartEpoch(epoch(d), input.weekStart);
      weeks.set(w, (weeks.get(w) ?? 0) + 1);
    }
    for (const w of [...weeks.keys()].sort((a, b) => a - b))
      if (weeks.get(w) === 7)
        perfectWeeks.push({
          value: perfectWeeks.length + 1,
          day: fromEpoch(w + 6),
          workoutId: null,
          entry: { day: fromEpoch(w), endDay: fromEpoch(w + 6), value: null, workouts: [], challenge: null },
        });
  }
  const doubleMove: Point[] = [];
  for (const r of rings)
    if (r.move !== null && r.move >= 2 - EPS)
      doubleMove.push({
        value: doubleMove.length + 1,
        day: r.day,
        workoutId: null,
        entry: { day: r.day, endDay: r.day, value: r.move, workouts: [], challenge: null },
      });

  const challenges: Point[] = input.challengeDays
    .map((c): EvalChallenge => (typeof c === 'string' ? { day: c, key: null } : c))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    .map((c, i) => ({
      value: i + 1,
      day: c.day,
      workoutId: null,
      entry: { day: c.day, endDay: c.day, value: null, workouts: [], challenge: c.key },
    }));

  // per-sport sequences (cumulative distance, best single distance); multisport legs count as single efforts
  const sportCum = new Map<string, Point[]>();
  for (const w of ws) {
    if (!(w.distanceM > 0)) continue;
    const cum = sportCum.get(w.sport) ?? [];
    const value = (cum[cum.length - 1]?.value ?? 0) + w.distanceM;
    cum.push({ value, day: w.day, workoutId: w.id, entry: workoutEntry(w, w.distanceM), src: w });
    sportCum.set(w.sport, cum);
  }
  const singles = [...ws, ...(input.legs ?? [])].sort((a, b) => a.startTs - b.startTs || a.id - b.id);
  const sportBest = new Map<string, Point[]>();
  for (const w of singles) {
    if (!(w.distanceM > 0)) continue;
    const best = sportBest.get(w.sport) ?? [];
    if (w.distanceM > (best[best.length - 1]?.value ?? 0))
      best.push({ value: w.distanceM, day: w.day, workoutId: w.id, entry: workoutEntry(w, w.distanceM), src: w });
    sportBest.set(w.sport, best);
  }
  // triathlon days: the longest swim, ride and run of every local day
  const triDays = new Map<string, TriDay>();
  singles.forEach((w, i) => {
    if (!isTriSport(w.sport)) return;
    const d = triDays.get(w.day) ?? {};
    if (w.distanceM > legM(d, w.sport)) d[w.sport] = { w, i };
    triDays.set(w.day, d);
  });
  const triDaysInOrder = [...triDays].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  /**
   * A triathlon distance over the days: the days that reach every leg (the first one earned it, with its first leg)
   * and the best day before.
   */
  const triathlon = (key: string) => {
    const t = TRIATHLON_DISTANCES.find((x) => x.key === key)!;
    const total = t.swim + t.ride + t.run;
    let best = 0;
    let bestEntry: Entry | null = null;
    const reached: Point[] = [];
    for (const [day, d] of triDaysInOrder) {
      const legs = triLegs(d);
      const covered = triCovered(d, t);
      const entry: Entry = { day, endDay: day, value: covered, workouts: legs.map((l) => entryWorkout(l.w)), challenge: null };
      if (covered > best) {
        best = covered;
        bestEntry = entry;
      }
      if (triReached(d, t)) reached.push({ value: total, day, workoutId: legs[0]!.w.id, entry });
    }
    return { progress: reached.length ? total : best, bestEntry, reached };
  };

  return {
    firstWorkoutOn,
    activeSet,
    workoutsBetween,
    workoutEntry,
    ringOn,
    activities,
    elevation,
    early,
    night,
    variety,
    dRuns,
    wRuns,
    weekends,
    ringRuns,
    perfectWeeks,
    doubleMove,
    challenges,
    sportCum,
    sportBest,
    singles,
    triathlon,
  };
}

type Facts = ReturnType<typeof prepare>;
type SeriesKind = Extract<
  AchievementKind,
  'activities' | 'variety' | 'sport_distance' | 'elevation' | 'early_bird' | 'night_owl' | 'weekend_warrior' | 'perfect_week' | 'double_move' | 'challenges'
>;
type DayStreakKind = Extract<AchievementKind, 'daily_streak' | 'move_streak' | 'exercise_streak' | 'stand_streak'>;

/** The running count or sum of a count kind, in order. */
function series(kind: SeriesKind, sport: string | null, f: Facts): Point[] {
  switch (kind) {
    case 'activities':
      return f.activities;
    case 'variety':
      return f.variety;
    case 'sport_distance':
      return f.sportCum.get(sport!) ?? [];
    case 'elevation':
      return f.elevation;
    case 'early_bird':
      return f.early;
    case 'night_owl':
      return f.night;
    case 'weekend_warrior':
      return f.weekends;
    case 'perfect_week':
      return f.perfectWeeks;
    case 'double_move':
      return f.doubleMove;
    case 'challenges':
      return f.challenges;
  }
}

const RING_OF = { move_streak: 'move', exercise_streak: 'exercise', stand_streak: 'stand' } as const;

function dayRunsOf(kind: DayStreakKind, f: Facts): Run[] {
  return kind === 'daily_streak' ? f.dRuns : f.ringRuns[RING_OF[kind]];
}

const SERIES_UNITS: Record<SeriesKind, TrophyEntryUnit> = {
  activities: 'activity',
  variety: 'activity',
  sport_distance: 'activity',
  elevation: 'activity',
  early_bird: 'activity',
  night_owl: 'activity',
  weekend_warrior: 'weekend',
  perfect_week: 'week',
  double_move: 'day',
  challenges: 'challenge',
};

/** The first day of the `n`-th week of a weekly run on which there was an activity. */
function firstActiveDayOfWeek(f: Facts, run: Run, n: number): string | null {
  const weekStartDay = plusDays(run.start, (n - 1) * 7);
  for (let i = 0; i < 7; i++) {
    const x = plusDays(weekStartDay, i);
    if (f.activeSet.has(x)) return x;
  }
  return null;
}

function evaluate(d: AchievementDef, f: Facts): EvalResult {
  const result = (progress: number, p: Point | null): EvalResult => ({
    key: d.key,
    progress,
    earnedDay: p?.day ?? null,
    workoutId: p?.workoutId ?? null,
  });
  switch (d.kind) {
    case 'activities':
    case 'variety':
    case 'sport_distance':
    case 'elevation':
    case 'early_bird':
    case 'night_owl':
    case 'weekend_warrior':
    case 'perfect_week':
    case 'double_move':
    case 'challenges': {
      const s = series(d.kind, d.sport, f);
      return result(maxOf(s), crossing(s, d.threshold));
    }
    case 'longest': {
      const pts = f.sportBest.get(d.sport!) ?? [];
      return result(maxOf(pts), crossing(pts, d.threshold * DISTANCE_TOLERANCE));
    }
    case 'triathlon': {
      const tri = f.triathlon(d.name!);
      return result(tri.progress, tri.reached[0] ?? null);
    }
    case 'daily_streak':
    case 'move_streak':
    case 'exercise_streak':
    case 'stand_streak': {
      const runs = dayRunsOf(d.kind, f);
      const { run, earned } = streakRun(runs, d.threshold);
      const day = earned ? plusDays(run!.start, d.threshold - 1) : null;
      // the first activity of the day that completed the streak (ring streaks have none)
      const workoutId = day && d.kind === 'daily_streak' ? (f.firstWorkoutOn.get(day) ?? null) : null;
      return { key: d.key, progress: longestOf(runs), earnedDay: day, workoutId };
    }
    case 'weekly_streak': {
      // the week that completed the streak: its first active day
      const { run, earned } = streakRun(f.wRuns, d.threshold);
      const day = earned ? firstActiveDayOfWeek(f, run!, d.threshold) : null;
      return {
        key: d.key,
        progress: longestOf(f.wRuns),
        earnedDay: day,
        workoutId: day ? (f.firstWorkoutOn.get(day) ?? null) : null,
      };
    }
  }
}

/** Evaluate every achievement of the catalog against the athlete's history. */
export function evaluateAchievements(defs: AchievementDef[], input: EvalInput): EvalResult[] {
  const f = prepare(input);
  return defs.map((d) => evaluate(d, f));
}

/**
 * What counts for one trophy, from the same facts and rules as its evaluation (so the list always agrees with the
 * trophy): the counted entries of count and sum kinds with the running total, the activities (multisport legs
 * included) or triathlon days that reach a distance or else the best attempt, and for streaks the run that earned the
 * trophy or else the longest one so far. Entries are in the order they happened; exactly one is `earning` when the
 * trophy is earned.
 */
export function contributionsOf(d: AchievementDef, input: EvalInput): Contributions {
  return listOf(d, prepare(input));
}

/** The evaluation of one trophy and what counts for it, from one reading of the history. */
export function detailOf(d: AchievementDef, input: EvalInput): { result: EvalResult; contributions: Contributions } {
  const f = prepare(input);
  return { result: evaluate(d, f), contributions: listOf(d, f) };
}

function listOf(d: AchievementDef, f: Facts): Contributions {
  const listed = (e: Entry, total: number | null, earning: boolean): ContributionEntry => ({ ...e, total, earning });
  switch (d.kind) {
    case 'activities':
    case 'variety':
    case 'sport_distance':
    case 'elevation':
    case 'early_bird':
    case 'night_owl':
    case 'weekend_warrior':
    case 'perfect_week':
    case 'double_move':
    case 'challenges': {
      const s = series(d.kind, d.sport, f);
      const c = crossing(s, d.threshold);
      return { unit: SERIES_UNITS[d.kind], basis: 'counted', run: null, entries: s.map((p) => listed(p.entry, p.value, p === c)) };
    }
    case 'longest': {
      const threshold = d.threshold * DISTANCE_TOLERANCE;
      const pts = f.sportBest.get(d.sport!) ?? [];
      const c = crossing(pts, threshold);
      if (!c) {
        const best = pts[pts.length - 1];
        return { unit: 'activity', basis: 'best', run: null, entries: best ? [listed(best.entry, null, false)] : [] };
      }
      const qualifying = f.singles.filter((w) => w.sport === d.sport && w.distanceM > 0 && reaches(w.distanceM, threshold));
      return {
        unit: 'activity',
        basis: 'qualifying',
        run: null,
        entries: qualifying.map((w) => listed(f.workoutEntry(w, w.distanceM), null, w === c.src)),
      };
    }
    case 'triathlon': {
      const tri = f.triathlon(d.name!);
      if (!tri.reached.length)
        return { unit: 'tri_day', basis: 'best', run: null, entries: tri.bestEntry ? [listed(tri.bestEntry, null, false)] : [] };
      return { unit: 'tri_day', basis: 'qualifying', run: null, entries: tri.reached.map((p, i) => listed(p.entry, null, i === 0)) };
    }
    case 'daily_streak':
    case 'move_streak':
    case 'exercise_streak':
    case 'stand_streak': {
      const { run, earned } = streakRun(dayRunsOf(d.kind, f), d.threshold);
      const ring = d.kind === 'daily_streak' ? null : RING_OF[d.kind];
      const entries = Array.from({ length: run?.length ?? 0 }, (_, i) => {
        const day = plusDays(run!.start, i);
        const value = ring ? (f.ringOn.get(day)?.[ring] ?? null) : null;
        const workouts = ring ? [] : f.workoutsBetween(day, day);
        return listed({ day, endDay: day, value, workouts, challenge: null }, i + 1, earned && i === d.threshold - 1);
      });
      return { unit: 'day', basis: earned ? 'earned_run' : 'best_run', run, entries };
    }
    case 'weekly_streak': {
      const { run, earned } = streakRun(f.wRuns, d.threshold);
      const entries = Array.from({ length: run?.length ?? 0 }, (_, i) => {
        const start = plusDays(run!.start, 7 * i);
        const end = plusDays(start, 6);
        return listed({ day: start, endDay: end, value: null, workouts: f.workoutsBetween(start, end), challenge: null }, i + 1, earned && i === d.threshold - 1);
      });
      // a weekly run ends on the last active day of its last week
      let end = run ? plusDays(run.end, 6) : null;
      while (run && end && end > run.end && !f.activeSet.has(end)) end = plusDays(end, -1);
      return { unit: 'week', basis: earned ? 'earned_run' : 'best_run', run: run && { ...run, end: end! }, entries };
    }
  }
}
