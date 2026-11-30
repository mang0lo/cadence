import { describe, expect, it } from 'vitest';
import { DISTANCE_TOLERANCE } from '@cadence/shared';
import {
  buildCatalog,
  contributionsOf,
  evaluateAchievements,
  type AchievementDef,
  type EvalChallenge,
  type EvalInput,
  type EvalRingDay,
  type EvalWorkout,
} from '../src/features/consistency/achievements';
import { localParts, plusDays } from '../src/features/consistency/days';

/**
 * What counts for a trophy (contributionsOf): built from the same facts and rules as evaluateAchievements, so the
 * list of a trophy always agrees with its progress, the day it was earned and the activity that earned it.
 */
let nextId = 1;
const P2 = (n: number) => String(n).padStart(2, '0');

/** A workout starting at the local wall-clock `time` of `day`, `tzMin` east of UTC (default: CET). */
function workout(day: string, sport: string, o: Partial<EvalWorkout> & { time?: string; tzMin?: number } = {}): EvalWorkout {
  const { time = '18:00', tzMin = 60, ...rest } = o;
  const startTs = Date.parse(`${day}T${time}:00Z`) / 1000 - tzMin * 60;
  const p = localParts(startTs, tzMin);
  return { id: nextId++, sport, startTs, day: p.day, weekday: p.weekday, hour: p.hour, distanceM: 0, elevationM: 0, ...rest };
}

const inputOf = (workouts: EvalWorkout[], o: Partial<EvalInput> = {}): EvalInput => ({
  workouts: [...workouts].sort((a, b) => a.startTs - b.startTs || a.id - b.id),
  rings: [],
  weekStart: 1,
  challengeDays: [],
  ...o,
});

function defOf(key: string, input: EvalInput): AchievementDef {
  const d = buildCatalog({ sports: input.workouts.map((w) => w.sport), hasRings: input.rings.length > 0 }).find((x) => x.key === key);
  if (!d) throw new Error(`No trophy ${key}`);
  return d;
}

const evalOf = (d: AchievementDef, input: EvalInput) => evaluateAchievements([d], input)[0]!;
const ids = (e: { workouts: { id: number }[] }) => e.workouts.map((w) => w.id);

/** The list agrees with the evaluation of the trophy: progress, earned day and the activity that earned it. */
function expectAgreement(d: AchievementDef, input: EvalInput) {
  const r = evalOf(d, input);
  const c = contributionsOf(d, input);
  const earning = c.entries.filter((e) => e.earning);
  expect(earning, d.key).toHaveLength(r.earnedDay ? 1 : 0);
  const e = earning[0];
  if (e) {
    expect(e.day <= r.earnedDay! && r.earnedDay! <= e.endDay, `${d.key}: ${e.day}…${e.endDay} vs ${r.earnedDay}`).toBe(true);
    if (r.workoutId !== null) expect(ids(e), d.key).toContain(r.workoutId);
    else expect(c.unit === 'day' || c.unit === 'week' || c.unit === 'challenge', d.key).toBe(true);
  }
  for (let i = 1; i < c.entries.length; i++) expect(c.entries[i - 1]!.day <= c.entries[i]!.day, d.key).toBe(true);
  switch (c.basis) {
    case 'counted': {
      expect(c.entries.at(-1)?.total ?? 0, d.key).toBeCloseTo(r.progress, 6);
      if (e) {
        const i = c.entries.indexOf(e);
        expect(e.total!, d.key).toBeGreaterThanOrEqual(d.threshold - 1e-6);
        if (i > 0) expect(c.entries[i - 1]!.total!, d.key).toBeLessThan(d.threshold - 1e-6);
      }
      break;
    }
    case 'qualifying':
      expect(c.entries[0]!.earning, d.key).toBe(true);
      for (const x of c.entries) expect(x.value!, d.key).toBeGreaterThanOrEqual(d.threshold * DISTANCE_TOLERANCE - 1e-6);
      if (d.kind === 'longest') expect(Math.max(...c.entries.map((x) => x.value!)), d.key).toBeCloseTo(r.progress, 6);
      break;
    case 'best':
      expect(r.earnedDay, d.key).toBeNull();
      expect(c.entries.length, d.key).toBeLessThanOrEqual(1);
      if (c.entries[0]) expect(c.entries[0].value!, d.key).toBeCloseTo(r.progress, 6);
      else expect(r.progress, d.key).toBe(0);
      break;
    case 'earned_run':
      expect(c.run!.length, d.key).toBeGreaterThanOrEqual(d.threshold);
      expect(c.entries, d.key).toHaveLength(c.run!.length);
      expect(e!.total, d.key).toBe(d.threshold);
      break;
    case 'best_run':
      expect(r.earnedDay, d.key).toBeNull();
      expect(c.run?.length ?? 0, d.key).toBe(r.progress);
      expect(c.entries, d.key).toHaveLength(r.progress);
      break;
  }
  return c;
}

/** Deterministic random numbers (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Two years of varied training: a 10-day and a 51-day streak, random days between, starts at every hour in winter and
 * summer time, multisport days with legs, ring days with a closed block and monthly challenges.
 */
function history(seed: number, weekStart: 0 | 1): EvalInput {
  const r = rng(seed);
  const sports = ['run', 'ride', 'swim', 'walk', 'hike', 'yoga', 'strength', 'transition'];
  const ws: EvalWorkout[] = [];
  const legs: EvalWorkout[] = [];
  const rings: EvalRingDay[] = [];
  const challenges: EvalChallenge[] = [];
  const start = '2024-03-01';
  for (let i = 0; i < 730; i++) {
    const day = plusDays(start, i);
    const rest = i === 10 || i === 99 || i === 151;
    if (i < 10 || (i >= 100 && i <= 150) || (!rest && r() < 0.55)) {
      for (let k = r() < 0.25 ? 2 : 1; k > 0; k--) {
        const sport = sports[Math.floor(r() * sports.length)]!;
        const distanceM =
          sport === 'run' ? 2000 + r() * 45_000 : sport === 'ride' ? 10_000 + r() * 200_000 : sport === 'swim' ? 500 + r() * 4500 : sport === 'walk' || sport === 'hike' ? r() * 20_000 : 0;
        const time = `${P2(Math.floor(r() * 24))}:${P2(Math.floor(r() * 60))}`;
        ws.push(workout(day, sport, { time, tzMin: day.slice(5, 7) >= '04' && day.slice(5, 7) <= '10' ? 120 : 60, distanceM, elevationM: sport === 'swim' || sport === 'yoga' ? 0 : r() * 1500 }));
      }
    }
    if (i % 97 === 50) {
      const m = workout(day, 'multisport', { time: '07:00', distanceM: 60_000 });
      ws.push(m);
      legs.push(
        { ...m, sport: 'swim', distanceM: 1500 + r() * 2500 },
        { ...m, sport: 'ride', startTs: m.startTs + 3000, distanceM: 40_000 + r() * 150_000 },
        { ...m, sport: 'run', startTs: m.startTs + 9000, distanceM: 10_000 + r() * 33_000 },
      );
    }
    const block = i >= 200 && i < 262;
    const frac = () => (block ? 1 + r() * 1.2 : r() < 0.8 ? 1 + r() * 1.3 : r());
    rings.push({ day, move: frac(), exercise: frac(), stand: block || r() < 0.95 ? 1 : 0.5 });
    if (day.endsWith('-20') && r() < 0.7) challenges.push({ day, key: 'activities10' }, { day: plusDays(day, -5), key: 'run50' });
  }
  challenges.reverse(); // any order
  return { ...inputOf(ws), legs, rings, weekStart, challengeDays: challenges };
}

describe('what counts for a trophy', () => {
  it.each([
    [1, 1],
    [7, 0],
  ] as const)('agrees with the evaluation of every trophy (seed %i, week start %i)', (seed, weekStart) => {
    const input = history(seed, weekStart);
    const catalog = buildCatalog({ sports: input.workouts.map((w) => w.sport), hasRings: true });
    const seen = new Set<string>();
    for (const d of catalog) seen.add(`${d.kind}:${expectAgreement(d, input).basis}`);
    // the history has earned and open trophies of every list type
    for (const k of ['daily_streak', 'weekly_streak', 'move_streak']) {
      expect(seen).toContain(`${k}:earned_run`);
      expect(seen).toContain(`${k}:best_run`);
    }
    for (const k of ['longest', 'triathlon']) {
      expect(seen).toContain(`${k}:qualifying`);
      expect(seen).toContain(`${k}:best`);
    }
    for (const k of ['activities', 'early_bird', 'night_owl', 'weekend_warrior', 'variety', 'perfect_week', 'double_move', 'challenges', 'elevation', 'sport_distance'])
      expect(seen).toContain(`${k}:counted`);
  });
});

describe('the list of each kind', () => {
  it('lists early bird starts by the local time of each activity, in winter and summer time', () => {
    const ws = [
      workout('2026-01-10', 'run', { time: '06:30', tzMin: 60 }),
      workout('2026-03-28', 'run', { time: '04:00', tzMin: 60 }), // the last Saturday of winter time
      workout('2026-03-29', 'run', { time: '06:59', tzMin: 120 }), // the first morning of summer time
      workout('2026-07-04', 'ride', { time: '07:10', tzMin: 120 }), // 06:10 in winter time: no early bird
      workout('2026-07-05', 'swim', { time: '03:59', tzMin: 120 }), // a night owl
      workout('2026-07-06', 'walk', { time: '05:15', tzMin: 120 }),
    ];
    const input = inputOf(ws);
    const c = contributionsOf(defOf('early_bird.1', input), input);
    expect(c).toMatchObject({ unit: 'activity', basis: 'counted', run: null });
    expect(c.entries.map((e) => [ids(e)[0], e.total, e.earning])).toEqual([
      [ws[0]!.id, 1, true],
      [ws[1]!.id, 2, false],
      [ws[2]!.id, 3, false],
      [ws[5]!.id, 4, false],
    ]);
    expect(contributionsOf(defOf('early_bird.10', input), input).entries.filter((e) => e.earning)).toEqual([]);
    expect(contributionsOf(defOf('night_owl.1', input), input).entries.map((e) => ids(e)[0])).toEqual([ws[4]!.id]);
  });

  it('lists every activity with the running count, distance or climbing, and the first of each sport', () => {
    const ws = [
      workout('2026-01-01', 'ride', { distanceM: 60_000, elevationM: 900 }),
      workout('2026-01-02', 'run', { distanceM: 10_000, elevationM: 0 }),
      workout('2026-01-03', 'ride', { distanceM: 45_000, elevationM: 150 }),
      workout('2026-01-04', 'transition'),
      workout('2026-01-05', 'yoga'),
    ];
    const input = inputOf(ws);
    const activities = contributionsOf(defOf('activities.1', input), input);
    expect(activities.entries.map((e) => [e.total, e.value, e.earning])).toEqual([
      [1, null, true],
      [2, null, false],
      [3, null, false],
      [4, null, false],
      [5, null, false],
    ]);
    const ride = contributionsOf(defOf('sport_distance.ride.100000', input), input);
    expect(ride.entries.map((e) => [ids(e)[0], e.value, e.total, e.earning])).toEqual([
      [ws[0]!.id, 60_000, 60_000, false],
      [ws[2]!.id, 45_000, 105_000, true],
    ]);
    const climb = contributionsOf(defOf('elevation.1000', input), input);
    expect(climb.entries.map((e) => [ids(e)[0], e.value, e.total, e.earning])).toEqual([
      [ws[0]!.id, 900, 900, false],
      [ws[2]!.id, 150, 1050, true],
    ]);
    const variety = contributionsOf(defOf('variety.3', input), input);
    expect(variety.entries.map((e) => [ids(e)[0], e.total, e.earning])).toEqual([
      [ws[0]!.id, 1, false],
      [ws[1]!.id, 2, false],
      [ws[4]!.id, 3, true],
    ]);
  });

  it('lists the activities and multisport legs that reach a distance, else the best attempt', () => {
    const multi = workout('2026-07-05', 'multisport', { time: '07:00', distanceM: 62_000 });
    const legs = [
      { ...multi, sport: 'swim', distanceM: 1500 },
      { ...multi, sport: 'ride', startTs: multi.startTs + 2400, distanceM: 40_500 },
      { ...multi, sport: 'run', startTs: multi.startTs + 6000, distanceM: 10_020 },
    ];
    const ws = [workout('2026-06-01', 'run', { distanceM: 4970 }), workout('2026-06-02', 'run', { distanceM: 4980 }), multi, workout('2026-07-10', 'run', { distanceM: 8000 })];
    const input = inputOf(ws, { legs });
    const fiveK = contributionsOf(defOf('longest.run.5000', input), input);
    expect(fiveK.basis).toBe('qualifying');
    expect(fiveK.entries.map((e) => [e.workouts, e.value, e.earning])).toEqual([
      [[{ id: ws[1]!.id, leg: null }], 4980, true],
      [[{ id: multi.id, leg: { sport: 'run', distanceM: 10_020 } }], 10_020, false],
      [[{ id: ws[3]!.id, leg: null }], 8000, false],
    ]);
    const half = contributionsOf(defOf('longest.run.21097.5', input), input);
    expect(half.basis).toBe('best');
    expect(half.entries.map((e) => [ids(e)[0], e.value, e.earning])).toEqual([[multi.id, 10_020, false]]);
    expect(evalOf(defOf('longest.run.21097.5', input), input).progress).toBe(10_020);
    // a sport without a single distance has nothing to show
    const none = inputOf([workout('2026-01-01', 'run')]);
    expect(contributionsOf(defOf('longest.run.5000', none), none)).toMatchObject({ basis: 'best', entries: [] });
  });

  it('lists triathlon days with their legs, earned by the first leg (not a warm-up before)', () => {
    const warmUp = workout('2026-06-07', 'run', { time: '06:30', distanceM: 2000 });
    const swim = workout('2026-06-07', 'swim', { time: '08:00', distanceM: 1500 });
    const ride = workout('2026-06-07', 'ride', { time: '09:00', distanceM: 40_200 });
    const run = workout('2026-06-07', 'run', { time: '11:00', distanceM: 9980 }); // GPS a hair short: within the tolerance
    const input = inputOf([warmUp, swim, ride, run, workout('2026-06-20', 'swim', { distanceM: 1000 })]);
    const olympic = defOf('triathlon.51500', input);
    expect(evalOf(olympic, input)).toMatchObject({ earnedDay: '2026-06-07', workoutId: swim.id, progress: 51_500 });
    const c = contributionsOf(olympic, input);
    expect(c).toMatchObject({ unit: 'tri_day', basis: 'qualifying' });
    expect(c.entries).toEqual([
      {
        day: '2026-06-07',
        endDay: '2026-06-07',
        value: 1500 + 40_000 + 9980,
        total: null,
        earning: true,
        workouts: [swim, ride, run].map((w) => ({ id: w.id, leg: null })),
        challenge: null,
      },
    ]);
    const half = contributionsOf(defOf('triathlon.112997.5', input), input);
    expect(half.basis).toBe('best');
    expect(half.entries.map((e) => [e.day, e.value, ids(e)])).toEqual([['2026-06-07', 1500 + 40_200 + 9980, [swim.id, ride.id, run.id]]]);
  });
});

describe('the lists of streaks, weekends, rings and challenges', () => {
  it('lists the streak that earned a streak trophy, else the longest so far (the latest of equal ones)', () => {
    const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => plusDays(from, i));
    const ws = [
      ...days('2026-01-05', 8).map((d) => workout(d, 'walk')),
      workout('2026-01-07', 'run', { time: '06:00' }), // a second activity on the third day
      ...days('2026-02-01', 12).map((d) => workout(d, 'walk')),
      ...days('2026-03-01', 12).map((d) => workout(d, 'walk')),
    ];
    const input = inputOf(ws);
    const seven = contributionsOf(defOf('daily_streak.7', input), input);
    expect(seven).toMatchObject({ unit: 'day', basis: 'earned_run', run: { start: '2026-01-05', end: '2026-01-12', length: 8 } });
    expect(seven.entries.map((e) => [e.day, e.total, e.earning])).toEqual(days('2026-01-05', 8).map((d, i) => [d, i + 1, i === 6]));
    // every activity of the day, in order
    expect(ids(seven.entries[2]!)).toEqual([ws[8]!.id, ws[2]!.id]);
    const thirty = contributionsOf(defOf('daily_streak.30', input), input);
    expect(thirty).toMatchObject({ basis: 'best_run', run: { start: '2026-03-01', length: 12 } });
    expect(thirty.entries.some((e) => e.earning)).toBe(false);
  });

  it('lists the weeks of a weekly streak and the weekends with all their activities', () => {
    // Saturday + Sunday on 3 weekends in a row, a Wednesday between
    const ws = [
      workout('2026-01-03', 'run'),
      workout('2026-01-04', 'ride', { time: '08:00' }),
      workout('2026-01-04', 'yoga', { time: '20:00' }),
      workout('2026-01-07', 'swim'),
      workout('2026-01-10', 'run'),
      workout('2026-01-11', 'run'),
      workout('2026-01-17', 'run'),
      workout('2026-01-18', 'run'),
    ];
    const input = inputOf(ws, { weekStart: 1 });
    const weekly = contributionsOf(defOf('weekly_streak.4', input), input);
    // weeks from Monday: 29 Dec (3 + 4 Jan), 5 Jan, 12 Jan
    expect(weekly).toMatchObject({ unit: 'week', basis: 'best_run', run: { start: '2025-12-29', length: 3 } });
    expect(weekly.entries.map((e) => [e.day, e.endDay, e.total, ids(e)])).toEqual([
      ['2025-12-29', '2026-01-04', 1, [ws[0]!.id, ws[1]!.id, ws[2]!.id]],
      ['2026-01-05', '2026-01-11', 2, [ws[3]!.id, ws[4]!.id, ws[5]!.id]],
      ['2026-01-12', '2026-01-18', 3, [ws[6]!.id, ws[7]!.id]],
    ]);
    // with Sunday as the first day the same activities span four weeks: earned in the week of 18 January
    const sunday = inputOf(ws, { weekStart: 0 });
    const earned = contributionsOf(defOf('weekly_streak.4', sunday), sunday);
    expect(earned).toMatchObject({ basis: 'earned_run', run: { start: '2025-12-28', length: 4 } });
    expect(earned.entries.filter((e) => e.earning).map((e) => [e.day, ids(e)])).toEqual([['2026-01-18', [ws[7]!.id]]]);
    const weekends = contributionsOf(defOf('weekend_warrior.4', input), input);
    expect(weekends).toMatchObject({ unit: 'weekend', basis: 'counted' });
    expect(weekends.entries.map((e) => [e.day, e.endDay, e.total, ids(e).length])).toEqual([
      ['2026-01-03', '2026-01-04', 1, 3],
      ['2026-01-10', '2026-01-11', 2, 2],
      ['2026-01-17', '2026-01-18', 3, 2],
    ]);
  });

  it('lists ring days, perfect weeks and double move days without activities', () => {
    const rings: EvalRingDay[] = Array.from({ length: 10 }, (_, i) => ({
      day: plusDays('2026-01-05', i),
      move: i === 2 ? 2.1 : 1.2,
      exercise: 1,
      stand: i === 8 ? 0.9 : 1,
    }));
    const input = inputOf([], { rings });
    const stand = contributionsOf(defOf('stand_streak.7', input), input);
    expect(stand).toMatchObject({ unit: 'day', basis: 'earned_run', run: { start: '2026-01-05', length: 8 } });
    expect(stand.entries.map((e) => [e.value, e.workouts.length])).toEqual(Array.from({ length: 8 }, () => [1, 0]));
    const move30 = contributionsOf(defOf('move_streak.30', input), input);
    expect(move30).toMatchObject({ basis: 'best_run', run: { length: 10 } });
    expect(move30.entries[2]!.value).toBe(2.1);
    const perfect = contributionsOf(defOf('perfect_week.1', input), input);
    expect(perfect).toMatchObject({ unit: 'week', basis: 'counted' });
    expect(perfect.entries).toEqual([{ day: '2026-01-05', endDay: '2026-01-11', value: null, total: 1, earning: true, workouts: [], challenge: null }]);
    const double = contributionsOf(defOf('double_move.1', input), input);
    expect(double.entries.map((e) => [e.day, e.value, e.total, e.earning])).toEqual([['2026-01-07', 2.1, 1, true]]);
  });

  it('lists the completed challenges in order (also from days alone)', () => {
    const input = inputOf([], {
      challengeDays: [
        { day: '2026-02-10', key: 'run50' },
        { day: '2026-01-20', key: 'activities10' },
        { day: '2026-01-20', key: 'climb1000' },
      ],
    });
    const c = contributionsOf(defOf('challenges.1', input), input);
    expect(c).toMatchObject({ unit: 'challenge', basis: 'counted' });
    expect(c.entries.map((e) => [e.day, e.challenge, e.total, e.earning])).toEqual([
      ['2026-01-20', 'activities10', 1, true],
      ['2026-01-20', 'climb1000', 2, false],
      ['2026-02-10', 'run50', 3, false],
    ]);
    const days = inputOf([], { challengeDays: ['2026-02-10', '2026-01-20'] });
    expect(contributionsOf(defOf('challenges.1', days), days).entries.map((e) => [e.day, e.challenge])).toEqual([
      ['2026-01-20', null],
      ['2026-02-10', null],
    ]);
  });
});
