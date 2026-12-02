import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DISTANCE_TOLERANCE, TRIATHLON_DISTANCES, type TrophyEntry, type TrophyEntryUnit } from '@cadence/shared';
import { migrateAll } from '../src/app';
import { updateSettings } from '../src/core/settings';
import { openDb, run, tx, type Db } from '../src/db/db';
import {
  buildCatalog,
  contributionsOf,
  detailOf,
  evaluateAchievements,
  type AchievementDef,
  type ContributionEntry,
  type Contributions,
  type EntryWorkout,
  type EvalChallenge,
  type EvalInput,
  type EvalResult,
  type EvalRingDay,
  type EvalWorkout,
} from '../src/features/consistency/achievements';
import { localParts } from '../src/features/consistency/days';
import { trophiesResponse, trophyDetail } from '../src/features/consistency/trophies';

/**
 * Every trophy and what counts for it against a naive reading of the rules, written without the code under test
 * (no prepare, no streak or day helpers): random histories of many seeds with starts at the hour boundaries in time
 * zones from −10 to +14 h, equal start times, multisport legs (also across midnight), distances right at a trophy's
 * distance and the GPS tolerance, ring days at the edge of a closed ring and challenges in any order.
 * `TROPHY_SEEDS=2000 TROPHY_DB_SEEDS=100 npx vitest run test/consistency-trophy-oracle.test.ts` runs more seeds.
 */
const SEEDS = Number(process.env.TROPHY_SEEDS) || 40;
const EPS = 1e-6;
const DAY_MS = 86_400_000;
const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / DAY_MS;
const dayStr = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const addDay = (d: string, n: number) => dayStr(dayNum(d) + n);
const weekdayOf = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const weekOf = (d: string, weekStart: 0 | 1) => addDay(d, -((weekdayOf(d) - weekStart + 7) % 7));
const closed = (f: number | null) => f !== null && f >= 1 - EPS;
const P2 = (n: number) => String(n).padStart(2, '0');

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

const SPORTS = ['run', 'run', 'ride', 'ride', 'swim', 'walk', 'hike', 'row', 'yoga', 'strength', 'transition', 'multisport'];
const EDGE_TIMES = ['00:00:00', '03:59:59', '04:00:00', '06:59:59', '07:00:00', '20:59:59', '21:00:00', '23:59:59'];
const ZONES = [-600, -480, -300, -210, 0, 60, 120, 330, 345, 540, 780, 840];
const LADDER: Record<string, number[]> = {
  run: [5000, 10000, 21097.5, 30000, 42195],
  ride: [25000, 40000, 90000, 100000, 160934.4, 180246],
  swim: [1000, 1500, 1900, 2000, 3800],
};

/** The local wall clock a workout was made at: its day, time and offset. */
interface Wall {
  day: string;
  time: string;
  tzMin: number;
}

/** A random history; `wall` holds each workout's intended local wall clock (checked against localParts). */
function history(seed: number): { input: EvalInput; wall: Map<EvalWorkout, Wall> } {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const start = addDay('2023-01-01', Math.floor(r() * 700));
  const span = Math.floor(r() ** 1.5 * 700);
  const density = r();
  const blocks = Array.from({ length: Math.floor(r() * 4) }, () => {
    const a = Math.floor(r() * span);
    return [a, a + Math.floor(r() ** 2 * 120)] as const;
  });
  const pool = Array.from({ length: span * 6 + 20 }, (_, i) => i + 1);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  const ws: EvalWorkout[] = [];
  const legs: EvalWorkout[] = [];
  const wall = new Map<EvalWorkout, Wall>();
  /** A workout (or a leg, `offS` after its start) at the local wall clock of `day` + `time`, `tzMin` east of UTC. */
  const make = (id: number, sport: string, day: string, time: string, tzMin: number, distanceM: number, elevationM: number, offS = 0, leg = false) => {
    const startTs = Date.parse(`${day}T${time}Z`) / 1000 - tzMin * 60 + offS;
    const local = new Date((startTs + tzMin * 60) * 1000);
    const w: EvalWorkout = {
      id,
      sport,
      startTs,
      day: local.toISOString().slice(0, 10),
      weekday: local.getUTCDay(),
      hour: local.getUTCHours(),
      distanceM,
      elevationM,
    };
    if (!leg) wall.set(w, { day, time, tzMin });
    return w;
  };
  const distanceOf = (sport: string): number => {
    const ladder = LADDER[sport];
    if (ladder && r() < 0.25) {
      const limit = pick(ladder) * DISTANCE_TOLERANCE;
      return pick([limit, limit - 3e-6, limit + 3e-6, limit / DISTANCE_TOLERANCE, limit * 0.98]);
    }
    if (sport === 'run') return r() < 0.1 ? 0 : 1000 + r() * 45_000;
    if (sport === 'ride') return 5000 + r() * 200_000;
    if (sport === 'swim') return 200 + r() * 4500;
    if (sport === 'walk' || sport === 'hike' || sport === 'row') return r() < 0.3 ? 0 : r() * 20_000;
    return r() < 0.1 ? r() * 500 : 0;
  };
  for (let i = 0; i < span; i++) {
    const day = addDay(start, i);
    if (!blocks.some(([a, b]) => i >= a && i < b) && r() >= density) continue;
    for (let k = 1 + Math.floor(r() ** 3 * 4); k > 0; k--) {
      const prev = ws[ws.length - 1];
      const sport = pick(SPORTS);
      const elevationM = r() < 0.4 ? 0 : pick([r() * 1500, 1000, 3798, 0.5]);
      let w: EvalWorkout;
      if (prev && r() < 0.06) {
        // the same start as the activity before
        w = { ...prev, id: pool.pop()!, sport, distanceM: distanceOf(sport), elevationM };
        wall.set(w, wall.get(prev)!);
      } else {
        const time = r() < 0.35 ? pick(EDGE_TIMES) : `${P2(Math.floor(r() * 24))}:${P2(Math.floor(r() * 60))}:${P2(Math.floor(r() * 60))}`;
        const month = Number(day.slice(5, 7));
        const tzMin = r() < 0.6 ? (month >= 4 && month <= 10 ? 120 : 60) : pick(ZONES);
        w = make(pool.pop()!, sport, day, time, tzMin, distanceOf(sport), elevationM);
      }
      ws.push(w);
      if (sport === 'multisport') {
        // a triathlon of a random distance, legs a hair short, missing or long; late starts end after midnight
        const tri = pick(TRIATHLON_DISTANCES);
        const f = () => pick([DISTANCE_TOLERANCE, 1, 1.05, 0.9, 0.5]);
        const plan: [string, number][] = [['swim', tri.swim * f()], ['transition', 300], ['ride', tri.ride * f()], ['transition', 150], ['run', tri.run * f()]];
        const t = wall.get(w)!;
        let off = 0;
        for (const [sp, dist] of plan) {
          if (r() < 0.1) continue;
          legs.push(make(w.id, sp, t.day, t.time, t.tzMin, dist, 0, off, true));
          off += 300 + Math.floor(r() * 3 * 3600);
        }
      } else if (r() < 0.04) {
        // swim, ride and run as separate activities after a short warm-up run
        const tz = wall.get(w)!.tzMin;
        for (const [h, sp] of [[6, 'run'], [8, 'swim'], [10, 'ride'], [16, 'run']] as const) {
          const dist = h === 6 ? 2000 : sp === 'swim' ? 1500 * pick([1, DISTANCE_TOLERANCE, 1.3]) : sp === 'ride' ? 40_000 * pick([1, 2.3, 4.6]) : 10_000 * pick([1, 2.2, 4.3]);
          ws.push(make(pool.pop()!, sp, day, `${P2(h)}:00:00`, tz, dist, 0));
        }
      }
    }
  }
  const rings: EvalRingDay[] = [];
  const ringDensity = r() < 0.2 ? 0 : r() < 0.15 ? 0.003 : r();
  /** A ring's share of its goal: closed in a streak block (also just at the goal), else anything. */
  const frac = (block: boolean): number | null => {
    const x = r();
    if (block) return x < 0.1 ? pick([1, 1 - 1e-7, 2, 2 - 1e-7, 2 - 1e-5]) : 1 + r() * 1.5;
    if (x < 0.05) return null;
    if (x < 0.15) return pick([1, 1 - 1e-7, 1 - 1e-5, 2, 2 - 1e-7, 2 - 1e-5, 0]);
    return r() < 0.75 ? 1 + r() * 1.5 : r();
  };
  for (let i = -20; i < span + 20; i++) {
    const block = ringDensity > 0 && blocks.some(([a, b]) => i >= a && i < b);
    if (!block && r() >= ringDensity) continue;
    rings.push({ day: addDay(start, i), move: frac(block), exercise: frac(block), stand: frac(block) });
  }
  const keys = ['activities10', 'run50', 'climb1000', null];
  const challengeDays: (string | EvalChallenge)[] = Array.from({ length: Math.floor(r() * 30) }, () => {
    const day = addDay(start, Math.floor(r() * (span + 1)));
    return r() < 0.3 ? day : { day, key: pick(keys) };
  });
  const sorted = [...ws].sort((a, b) => a.startTs - b.startTs || a.id - b.id);
  return { input: { workouts: sorted, legs, rings: r() < 0.5 ? rings.reverse() : rings, weekStart: r() < 0.5 ? 0 : 1, challengeDays }, wall };
}

interface Run {
  start: string;
  end: string;
  length: number;
}

/** Maximal runs of sorted unique days `step` days apart. */
function runsOf(days: string[], step: number): Run[] {
  const runs: Run[] = [];
  for (const d of [...new Set(days)].sort()) {
    const last = runs[runs.length - 1];
    if (last && dayNum(d) === dayNum(last.end) + step) {
      last.end = d;
      last.length++;
    } else runs.push({ start: d, end: d, length: 1 });
  }
  return runs;
}

/** The run that earned a streak trophy, else the longest so far (the latest of equally long ones). */
function streakOf(runs: Run[], threshold: number): { run: Run | null; earned: boolean } {
  const first = runs.find((x) => x.length >= threshold);
  if (first) return { run: first, earned: true };
  let best: Run | null = null;
  for (const x of runs) if (!best || x.length >= best.length) best = x;
  return { run: best, earned: false };
}

type Item = Omit<ContributionEntry, 'total' | 'earning' | 'endDay' | 'challenge'> & {
  endDay?: string;
  challenge?: string | null;
  amount: number;
  earnedDay?: string;
  workoutId: number | null;
};

/** The trophy and its list as the rules say, read naively from the input. */
function expected(d: AchievementDef, input: EvalInput): { result: EvalResult; contributions: Contributions } {
  const ws = input.workouts;
  const legSet = new Set(input.legs ?? []);
  const onDay = new Map<string, EvalWorkout[]>();
  for (const w of ws) onDay.set(w.day, [...(onDay.get(w.day) ?? []), w]);
  const ref = (w: EvalWorkout): EntryWorkout => ({ id: w.id, leg: legSet.has(w) ? { sport: w.sport, distanceM: w.distanceM } : null });
  const between = (from: string, to: string) => {
    const out: EntryWorkout[] = [];
    for (let day = from; day <= to; day = addDay(day, 1)) for (const w of onDay.get(day) ?? []) out.push(ref(w));
    return out;
  };
  const result = (progress: number, earnedDay: string | null, workoutId: number | null): EvalResult => ({ key: d.key, progress, earnedDay, workoutId });
  const counted = (unit: TrophyEntryUnit, items: Item[]) => {
    let total = 0;
    let hit = -1;
    const entries = items.map((x, i): ContributionEntry => {
      total += x.amount;
      if (hit < 0 && total >= d.threshold - EPS) hit = i;
      return { day: x.day, endDay: x.endDay ?? x.day, value: x.value, total, earning: false, workouts: x.workouts, challenge: x.challenge ?? null };
    });
    const h = items[hit];
    if (h) entries[hit]!.earning = true;
    const contributions: Contributions = { unit, basis: 'counted', run: null, entries };
    return { result: result(total, h ? (h.earnedDay ?? h.day) : null, h ? h.workoutId : null), contributions };
  };
  const activity = (w: EvalWorkout, value: number | null = null, amount = 1): Item => ({ day: w.day, value, amount, workouts: [ref(w)], workoutId: w.id });
  const singles = [...ws, ...(input.legs ?? [])]
    .map((w, i) => ({ w, i }))
    .sort((a, b) => a.w.startTs - b.w.startTs || a.w.id - b.w.id || a.i - b.i)
    .map((x) => x.w);
  const rings = [...input.rings].sort((a, b) => (a.day < b.day ? -1 : 1));

  switch (d.kind) {
    case 'activities':
      return counted('activity', ws.map((w) => activity(w)));
    case 'variety': {
      const seen = new Set<string>();
      return counted('activity', ws.filter((w) => w.sport !== 'transition' && !seen.has(w.sport) && !!seen.add(w.sport)).map((w) => activity(w)));
    }
    case 'sport_distance':
      return counted('activity', ws.filter((w) => w.sport === d.sport && w.distanceM > 0).map((w) => activity(w, w.distanceM, w.distanceM)));
    case 'elevation':
      return counted('activity', ws.filter((w) => w.elevationM > 0).map((w) => activity(w, w.elevationM, w.elevationM)));
    case 'early_bird':
      return counted('activity', ws.filter((w) => w.hour >= 4 && w.hour < 7).map((w) => activity(w)));
    case 'night_owl':
      return counted('activity', ws.filter((w) => w.hour >= 21 || w.hour < 4).map((w) => activity(w)));
    case 'weekend_warrior': {
      const sundays = [...onDay.keys()].filter((day) => weekdayOf(day) === 0 && onDay.has(addDay(day, -1))).sort();
      return counted(
        'weekend',
        sundays.map((sun) => ({ day: addDay(sun, -1), endDay: sun, value: null, amount: 1, workouts: between(addDay(sun, -1), sun), earnedDay: sun, workoutId: onDay.get(sun)![0]!.id })),
      );
    }
    case 'perfect_week': {
      const perfect = new Set(rings.filter((x) => closed(x.move) && closed(x.exercise) && closed(x.stand)).map((x) => x.day));
      const weeks = [...new Set([...perfect].map((day) => weekOf(day, input.weekStart)))]
        .sort()
        .filter((w) => Array.from({ length: 7 }, (_, i) => addDay(w, i)).every((x) => perfect.has(x)));
      return counted('week', weeks.map((w) => ({ day: w, endDay: addDay(w, 6), value: null, amount: 1, workouts: [], earnedDay: addDay(w, 6), workoutId: null })));
    }
    case 'double_move':
      return counted('day', rings.filter((x) => x.move !== null && x.move >= 2 - EPS).map((x) => ({ day: x.day, value: x.move, amount: 1, workouts: [], workoutId: null })));
    case 'challenges': {
      const cs = input.challengeDays
        .map((c, i) => ({ c: typeof c === 'string' ? { day: c, key: null } : c, i }))
        .sort((a, b) => (a.c.day < b.c.day ? -1 : a.c.day > b.c.day ? 1 : a.i - b.i));
      return counted('challenge', cs.map(({ c }) => ({ day: c.day, value: null, amount: 1, workouts: [], challenge: c.key, workoutId: null })));
    }
    case 'longest': {
      const mine = singles.filter((w) => w.sport === d.sport && w.distanceM > 0);
      const qualifying = mine.filter((w) => w.distanceM >= d.threshold * DISTANCE_TOLERANCE - EPS);
      const max = mine.reduce((m, w) => Math.max(m, w.distanceM), 0);
      const entry = (w: EvalWorkout, earning: boolean): ContributionEntry => ({ day: w.day, endDay: w.day, value: w.distanceM, total: null, earning, workouts: [ref(w)], challenge: null });
      if (qualifying.length)
        return {
          result: result(max, qualifying[0]!.day, qualifying[0]!.id),
          contributions: { unit: 'activity', basis: 'qualifying', run: null, entries: qualifying.map((w, i) => entry(w, i === 0)) },
        };
      const best = mine.find((w) => w.distanceM === max);
      return { result: result(max, null, null), contributions: { unit: 'activity', basis: 'best', run: null, entries: best ? [entry(best, false)] : [] } };
    }
    case 'triathlon': {
      const t = TRIATHLON_DISTANCES.find((x) => x.key === d.name)!;
      const legs = ['swim', 'ride', 'run'] as const;
      const days = new Map<string, Partial<Record<(typeof legs)[number], EvalWorkout>>>();
      for (const w of singles) {
        if (!(w.sport === 'swim' || w.sport === 'ride' || w.sport === 'run') || !(w.distanceM > 0)) continue;
        const x = days.get(w.day) ?? {};
        if (!x[w.sport] || w.distanceM > x[w.sport]!.distanceM) x[w.sport] = w;
        days.set(w.day, x);
      }
      let best = 0;
      let bestEntry: ContributionEntry | null = null;
      const reached: { entry: ContributionEntry; first: EvalWorkout }[] = [];
      for (const day of [...days.keys()].sort()) {
        const x = days.get(day)!;
        const done = legs.flatMap((sp) => x[sp] ?? []).sort((a, b) => singles.indexOf(a) - singles.indexOf(b));
        const covered = legs.reduce((s, sp) => s + Math.min(x[sp]?.distanceM ?? 0, t[sp]), 0);
        const entry: ContributionEntry = { day, endDay: day, value: covered, total: null, earning: false, workouts: done.map(ref), challenge: null };
        if (covered > best) [best, bestEntry] = [covered, entry];
        if (legs.every((sp) => (x[sp]?.distanceM ?? 0) >= t[sp] * DISTANCE_TOLERANCE)) reached.push({ entry: { ...entry }, first: done[0]! });
      }
      if (reached.length) {
        reached[0]!.entry.earning = true;
        const all = reached.map((x) => x.entry);
        return { result: result(t.swim + t.ride + t.run, all[0]!.day, reached[0]!.first.id), contributions: { unit: 'tri_day', basis: 'qualifying', run: null, entries: all } };
      }
      return { result: result(best, null, null), contributions: { unit: 'tri_day', basis: 'best', run: null, entries: bestEntry ? [bestEntry] : [] } };
    }
    case 'daily_streak':
    case 'move_streak':
    case 'exercise_streak':
    case 'stand_streak': {
      const ring = d.kind === 'daily_streak' ? null : ({ move_streak: 'move', exercise_streak: 'exercise', stand_streak: 'stand' } as const)[d.kind];
      const runs = runsOf(ring ? rings.filter((x) => closed(x[ring])).map((x) => x.day) : [...onDay.keys()], 1);
      const { run, earned } = streakOf(runs, d.threshold);
      const earnedDay = earned ? addDay(run!.start, d.threshold - 1) : null;
      const ringOn = new Map(rings.map((x) => [x.day, x]));
      const entries = Array.from({ length: run?.length ?? 0 }, (_, i): ContributionEntry => {
        const day = addDay(run!.start, i);
        const value = ring ? ringOn.get(day)![ring] : null;
        return { day, endDay: day, value, total: i + 1, earning: earned && i === d.threshold - 1, workouts: ring ? [] : between(day, day), challenge: null };
      });
      const workoutId = earnedDay && !ring ? onDay.get(earnedDay)![0]!.id : null;
      const progress = runs.reduce((m, x) => Math.max(m, x.length), 0);
      return { result: result(progress, earnedDay, workoutId), contributions: { unit: 'day', basis: earned ? 'earned_run' : 'best_run', run, entries } };
    }
    case 'weekly_streak': {
      const runs = runsOf([...onDay.keys()].map((day) => weekOf(day, input.weekStart)), 7);
      const { run, earned } = streakOf(runs, d.threshold);
      let earnedDay: string | null = null;
      if (earned) for (let i = 0; i < 7 && !earnedDay; i++) if (onDay.has(addDay(run!.start, 7 * (d.threshold - 1) + i))) earnedDay = addDay(run!.start, 7 * (d.threshold - 1) + i);
      const entries = Array.from({ length: run?.length ?? 0 }, (_, i): ContributionEntry => {
        const from = addDay(run!.start, 7 * i);
        return { day: from, endDay: addDay(from, 6), value: null, total: i + 1, earning: earned && i === d.threshold - 1, workouts: between(from, addDay(from, 6)), challenge: null };
      });
      let end = run ? addDay(run.end, 6) : null;
      while (end && !onDay.has(end)) end = addDay(end, -1);
      const progress = runs.reduce((m, x) => Math.max(m, x.length), 0);
      return {
        result: result(progress, earnedDay, earnedDay ? onDay.get(earnedDay)![0]!.id : null),
        contributions: { unit: 'week', basis: earned ? 'earned_run' : 'best_run', run: run && { ...run, end: end! }, entries },
      };
    }
  }
}

describe('every trophy and its list against a naive reading of the rules', () => {
  it(`agrees on ${SEEDS} random histories`, () => {
    const seen = new Set<string>();
    // and a few histories with nothing to list: no activity, rings only, a multisport workout without legs, indoor runs
    const at = (id: number, sport: string): EvalWorkout => ({ id, sport, startTs: 1_780_000_000 + id, day: '2026-05-28', weekday: 4, hour: 22, distanceM: 0, elevationM: 0 });
    const ringDay = { day: '2026-05-28', move: 0.5, exercise: 0.2, stand: null };
    const edges: EvalInput[] = [
      { workouts: [], rings: [], weekStart: 1, challengeDays: [] },
      { workouts: [], rings: [ringDay], weekStart: 0, challengeDays: [] },
      { workouts: [at(1, 'multisport'), at(2, 'yoga')], legs: [], rings: [ringDay], weekStart: 1, challengeDays: [] },
      { workouts: [at(1, 'run'), at(2, 'swim'), at(3, 'ride')], rings: [], weekStart: 1, challengeDays: [] },
    ];
    for (let seed = 1 - edges.length; seed <= SEEDS; seed++) {
      const { input, wall } = seed > 0 ? history(seed) : { input: edges[-seed]!, wall: null };
      // the local day and hour of a start, in every zone and at the hour boundaries
      for (const w of wall ? input.workouts : []) {
        const at = wall!.get(w)!;
        const want = { day: at.day, weekday: weekdayOf(at.day), hour: Number(at.time.slice(0, 2)) };
        expect(localParts(w.startTs, at.tzMin), `seed ${seed} ${at.day} ${at.time} ${at.tzMin}`).toEqual(want);
        expect({ day: w.day, weekday: w.weekday, hour: w.hour }).toEqual(want);
      }
      const catalog = buildCatalog({ sports: input.workouts.map((w) => w.sport), hasRings: input.rings.length > 0 });
      const results = evaluateAchievements(catalog, input);
      catalog.forEach((d, i) => {
        const want = expected(d, input);
        expect(results[i], `seed ${seed} ${d.key}`).toEqual(want.result);
        const c = contributionsOf(d, input);
        expect(c, `seed ${seed} ${d.key}`).toEqual(want.contributions);
        if (i % 7 === seed % 7) expect(detailOf(d, input), `seed ${seed} ${d.key}`).toEqual({ result: results[i], contributions: c });
        seen.add(`${d.kind}:${c.basis}:${results[i]!.earnedDay ? 'earned' : 'open'}:${c.entries.length ? 'some' : 'none'}`);
      });
    }
    // the histories had earned and open trophies of every kind, with and without entries
    const kinds = ['activities', 'variety', 'sport_distance', 'elevation', 'early_bird', 'night_owl', 'weekend_warrior', 'perfect_week', 'double_move', 'challenges'];
    for (const k of kinds) for (const s of ['counted:earned:some', 'counted:open:some', 'counted:open:none']) expect(seen, k).toContain(`${k}:${s}`);
    for (const k of ['longest', 'triathlon']) for (const s of ['qualifying:earned:some', 'best:open:some', 'best:open:none']) expect(seen, k).toContain(`${k}:${s}`);
    for (const k of ['daily_streak', 'weekly_streak', 'move_streak', 'exercise_streak', 'stand_streak'])
      for (const s of ['earned_run:earned:some', 'best_run:open:some', 'best_run:open:none']) expect(seen, k).toContain(`${k}:${s}`);
  });
});

describe('the trophy page from the database', () => {
  interface Row {
    name: string;
    sport: string;
    start_ts: number;
    tz_min: number;
    distance_m: number;
    elevation_gain_m: number;
  }
  /** Stores a history's workouts (with their legs) and rings; returns the visible rows by id. */
  function store(db: Db, athleteId: number, h: ReturnType<typeof history>, o: { idOffset: number; rings?: boolean; flag?: (id: number) => { hidden?: boolean; duplicateOf?: number } }) {
    const rows = new Map<number, Row>();
    tx(db, () => {
      for (const w of h.input.workouts) {
        const id = w.id + o.idOffset;
        const row: Row = { name: w.id % 3 ? '' : `Workout ${id}`, sport: w.sport, start_ts: w.startTs, tz_min: h.wall.get(w)!.tzMin, distance_m: w.distanceM, elevation_gain_m: w.elevationM };
        const f = o.flag?.(id) ?? {};
        run(
          db,
          `INSERT INTO workouts (id, athlete_id, ext_key, name, activity_type, sport, start_ts, end_ts, tz_min, duration_s, distance_m, elevation_gain_m, hidden, duplicate_of)
           VALUES (?, ?, ?, ?, 'HKWorkoutActivityTypeOther', ?, ?, ?, ?, 1800, ?, ?, ?, ?)`,
          [id, athleteId, `k${id}`, row.name, row.sport, row.start_ts, row.start_ts + 1800, row.tz_min, row.distance_m, row.elevation_gain_m, f.hidden ? 1 : 0, f.duplicateOf ?? null],
        );
        if (!f.hidden && f.duplicateOf === undefined) rows.set(id, row);
      }
      (h.input.legs ?? []).forEach((l, idx) =>
        run(
          db,
          `INSERT INTO workout_activities (workout_id, idx, activity_type, sport, start_ts, end_ts, duration_s, stats) VALUES (?, ?, 'HKWorkoutActivityTypeOther', ?, ?, ?, 600, ?)`,
          [l.id + o.idOffset, idx, l.sport, l.startTs, l.startTs + 600, JSON.stringify([{ type: 'HKQuantityTypeIdentifierDistanceWalkingRunning', sum: l.distanceM }])],
        ),
      );
      for (const x of o.rings === false ? [] : h.input.rings)
        run(
          db,
          `INSERT OR IGNORE INTO activity_summaries (athlete_id, day, active_energy_kcal, active_energy_goal_kcal, exercise_min, exercise_goal_min, stand_hours, stand_goal_hours)
           VALUES (?, ?, ?, 1, ?, 1, ?, 1)`,
          [athleteId, x.day, x.move, x.exercise, x.stand],
        );
    });
    return rows;
  }

  const dbSeeds = Number(process.env.TROPHY_DB_SEEDS) ? Array.from({ length: Number(process.env.TROPHY_DB_SEEDS) }, (_, i) => i + 1) : [3, 31, 36];
  it.each(dbSeeds)('pages through what counts for every trophy, without hidden, duplicate or other athletes’ activities (seed %i)', (seed) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-trophy-oracle-'));
    const db = openDb(path.join(dir, 'cadence.db'));
    try {
      migrateAll(db);
      const h = history(seed);
      updateSettings(db, 1, { weekStart: h.input.weekStart });
      run(db, "INSERT INTO athletes (id, name) VALUES (2, 'Other')");
      const rows = store(db, 1, h, { idOffset: 0 });
      const visible = [...rows.keys()];
      // hidden activities and duplicates of visible ones (multisport legs included), another athlete's history
      const r = rng(seed);
      store(db, 1, history(seed + 1000), { idOffset: 500_000, rings: false, flag: () => (r() < 0.5 || !visible.length ? { hidden: true } : { duplicateOf: visible[Math.floor(r() * visible.length)]! }) });
      store(db, 2, history(seed + 2000), { idOffset: 900_000 });

      const stored = new Map(trophiesResponse(db, 1).achievements.map((a) => [a.key, a]));
      const catalog = buildCatalog({ sports: h.input.workouts.map((w) => w.sport), hasRings: h.input.rings.length > 0 });
      expect([...stored.keys()]).toEqual(catalog.map((d) => d.key));
      const activity = (e: EntryWorkout) => {
        const w = rows.get(e.id)!;
        return { id: e.id, name: w.name, sport: w.sport, startTs: w.start_ts, tzMin: w.tz_min, distanceM: w.distance_m, elevationGainM: w.elevation_gain_m, leg: e.leg };
      };
      catalog.forEach((d, i) => {
        const limit = i % 5 === 0 ? 1 + Math.floor(r() * 30) : 500;
        const items: TrophyEntry[] = [];
        let first: ReturnType<typeof trophyDetail> = null;
        for (let offset = 0; ; offset += limit) {
          const page = trophyDetail(db, 1, d.key, { limit, offset })!;
          first ??= page;
          expect(page, d.key).toMatchObject({ limit, offset, total: first.total, earningIndex: first.earningIndex, fingerprint: first.fingerprint, achievement: first.achievement });
          items.push(...page.items);
          if (offset + limit >= page.total) break;
        }
        expect(first!.achievement, d.key).toEqual(stored.get(d.key));
        expect(first!.earningIndex, d.key).toBe(items.findIndex((e) => e.earning) < 0 ? null : items.findIndex((e) => e.earning));
        if (d.kind === 'challenges') return; // their days come from the database's monthly challenges
        const want = expected(d, h.input);
        expect(first, d.key).toMatchObject({ unit: want.contributions.unit, basis: want.contributions.basis, run: want.contributions.run, total: want.contributions.entries.length });
        expect(first!.achievement, d.key).toMatchObject({ progress: want.result.progress, earnedDay: want.result.earnedDay, workout: want.result.workoutId === null ? null : { id: want.result.workoutId } });
        expect(items, d.key).toEqual(want.contributions.entries.map(({ workouts, challenge, ...e }) => ({ ...e, activities: workouts.map(activity), challenge })));
      });
      expect(trophyDetail(db, 1, 'early_bird.11', { limit: 50, offset: 0 })).toBeNull();
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
