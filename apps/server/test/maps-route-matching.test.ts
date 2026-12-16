import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MapsRouteDetail, MapsRoutesResponse } from '@cadence/shared';
import { destination, haversine, type LatLon } from '../src/lib/geo';
import {
  assignRoutes,
  compareSignatures,
  corridorM,
  makeSignature,
  type RouteSignature,
} from '../src/features/maps/route-shapes';
import { VIENNA, insertWorkout, makeApp, runMapsSteps, trackAlong, type TestApp } from './maps-fixtures';

/**
 * Rides of one course that differ the way real recordings do – the other side of the road or the cycle path, a
 * later start, an earlier stop, GPS noise, a different turn somewhere – form one route; other ways between the same
 * ends, the way back and parallel streets do not.
 */

/** A street-grid course: legs of [bearing, meters]. */
function legs(from: LatLon, list: [number, number][]): LatLon[] {
  const out: LatLon[] = [from];
  for (const [b, m] of list) out.push(destination(...out[out.length - 1]!, b, m));
  return out;
}

const M_PER_DEG = 111_195;

/** The course moved sideways by `m` meters (positive = right of the direction of travel), corners mitred. */
function offset(points: LatLon[], m: number): LatLon[] {
  const k = Math.cos((points[0]![0] * Math.PI) / 180);
  const unit = (a: LatLon, b: LatLon): [number, number] => {
    const n = (b[0] - a[0]) * M_PER_DEG;
    const e = (b[1] - a[1]) * M_PER_DEG * k;
    const l = Math.hypot(n, e);
    return [n / l, e / l];
  };
  return points.map((p, i) => {
    // right-hand normal of a direction (north, east) is (−east, north)
    const dirs = [i > 0 ? unit(points[i - 1]!, p) : null, i < points.length - 1 ? unit(p, points[i + 1]!) : null]
      .filter((d) => d !== null)
      .map(([n, e]) => [-e, n] as const);
    let [n, e] = dirs.reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
    const l = Math.hypot(n, e);
    [n, e] = [n / l, e / l];
    const s = m / Math.max(0.3, n * dirs[0]![0] + e * dirs[0]![1]);
    return [p[0] + (n * s) / M_PER_DEG, p[1] + (e * s) / (M_PER_DEG * k)];
  });
}

const lengthOf = (points: LatLon[]) =>
  points.slice(1).reduce((s, p, i) => s + haversine(...points[i]!, ...p), 0);

/** The course without its first `m` meters. */
function trimStart(points: LatLon[], m: number): LatLon[] {
  let left = m;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const len = haversine(...a, ...b);
    if (len > left) {
      const f = left / len;
      return [[a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], ...points.slice(i)];
    }
    left -= len;
  }
  return points.slice(-1);
}
const trimEnd = (points: LatLon[], m: number) => trimStart([...points].reverse(), m).reverse();
const trim = (points: LatLon[], startM: number, endM: number) => trimEnd(trimStart(points, startM), endM);

/** The stretch between the fractions f0 and f1 of the course taken `m` meters to the side (another street). */
function sideStretch(points: LatLon[], f0: number, f1: number, m: number): LatLon[] {
  const total = lengthOf(points);
  return [
    ...trimEnd(points, total * (1 - f0)),
    ...offset(trim(points, total * f0, total * (1 - f1)), m),
    ...trimStart(points, total * f1),
  ];
}

const RIDE_LEGS: [number, number][] = [
  [90, 600],
  [0, 400],
  [90, 900],
  [180, 250],
  [90, 1100],
  [0, 700],
  [90, 800],
  [45, 500],
  [90, 1200],
  [180, 300],
  [90, 900],
  [0, 450],
  [90, 700],
  [135, 400],
  [90, 600],
];
/** ≈ 9.8 km across town with 14 turns. */
const RIDE = legs(VIENNA, RIDE_LEGS);

const sigOf = (points: LatLon[], seed: number, noiseM = 6): RouteSignature => {
  const tr = trackAlong(points, { speed: 6, noiseM, seed });
  return makeSignature(tr.lat, tr.lon, tr.dist)!;
};

describe('compareSignatures on a 10 km ride', () => {
  it('matches rides on the other side of the road that started later and stopped earlier', () => {
    const lane = sigOf(offset(RIDE, 8), 1);
    // the cycle path on the other side, started 120 m later and stopped 60 m earlier: sample by sample (the way
    // routes used to be compared) the tracks were up to 100 m apart, because the samples no longer lined up
    const path = sigOf(trim(offset(RIDE, -12), 120, 60), 2, 8);
    const r = compareSignatures(lane, path);
    expect(r.match).toBe(true);
    expect(r.mean!).toBeLessThan(30);
    expect(compareSignatures(path, lane).match).toBe(true);
  });

  it('absorbs a different turn on a short stretch', () => {
    const base = sigOf(RIDE, 3);
    // 3 % of the way one block (90 m) over
    const r = compareSignatures(base, sigOf(sideStretch(RIDE, 0.5, 0.53, 90), 4));
    expect(r.match).toBe(true);
    expect(r.outside!).toBeGreaterThan(0);
  });

  it('keeps another way between the same start and finish apart', () => {
    const base = sigOf(RIDE, 5);
    // 30 % of the way through other streets 300 m away
    expect(compareSignatures(base, sigOf(sideStretch(RIDE, 0.3, 0.6, 300), 6))).toMatchObject({
      match: false,
      reason: 'shape',
    });
    // a parallel street 120 m away for most of the way
    expect(compareSignatures(base, sigOf(sideStretch(RIDE, 0.15, 0.85, -120), 7))).toMatchObject({
      match: false,
      reason: 'shape',
    });
  });

  it('keeps the way back apart', () => {
    expect(compareSignatures(sigOf(RIDE, 8), sigOf([...RIDE].reverse(), 9))).toMatchObject({
      match: false,
      reason: 'start',
    });
  });

  it('widens the corridor with the length: the ends matter on long rides, not the side of the road', () => {
    expect(corridorM(3000)).toBe(60);
    expect(corridorM(10_000)).toBe(65);
    expect(corridorM(20_000)).toBe(105);
    expect(corridorM(100_000)).toBe(125);
    // the same course 45 m to the side all the way (a road with a parallel cycle path)
    const short = legs(VIENNA, RIDE_LEGS.slice(0, 5)); // ≈ 3.3 km
    expect(compareSignatures(sigOf(short, 10), sigOf(offset(short, 45), 11)).match).toBe(false);
    const long = legs(VIENNA, [...RIDE_LEGS, ...RIDE_LEGS, ...RIDE_LEGS.slice(0, 8)]); // ≈ 24.6 km
    expect(lengthOf(long)).toBeGreaterThan(24_000);
    expect(compareSignatures(sigOf(long, 12), sigOf(offset(long, 45), 13)).match).toBe(true);
  });
});

describe('assignRoutes on a 10 km ride', () => {
  it('groups a dozen differently recorded rides of one course into one route', () => {
    const variants: LatLon[][] = [
      RIDE,
      offset(RIDE, 15),
      trim(offset(RIDE, -10), 140, 0),
      trim(offset(RIDE, 5), 0, 150),
      trim(offset(RIDE, -18), 60, 90),
      sideStretch(trim(RIDE, 30, 30), 0.4, 0.43, -90),
      sideStretch(offset(RIDE, 12), 0.5, 1, -24), // switches to the other side halfway
      trim(offset(RIDE, 20), 100, 100),
      offset(RIDE, -6),
      sideStretch(trim(offset(RIDE, 8), 80, 20), 0.7, 0.73, 90),
      trim(offset(RIDE, -14), 20, 130),
      trim(offset(RIDE, 10), 150, 150),
    ];
    const rides = variants.map((points, i) => ({ id: i + 1, sport: 'ride', sig: sigOf(points, 20 + i, 4 + (i % 6)) }));
    const other = [
      { id: 101, sport: 'ride', sig: sigOf(sideStretch(RIDE, 0.3, 0.6, 300), 40) },
      { id: 102, sport: 'ride', sig: sigOf(sideStretch(RIDE, 0.3, 0.6, 300), 41) },
      { id: 103, sport: 'ride', sig: sigOf([...RIDE].reverse(), 42) },
      { id: 104, sport: 'ride', sig: sigOf([...RIDE].reverse(), 43) },
    ];
    const { assignment } = assignRoutes([], [...rides, ...other]);
    const routeOf = (id: number) => assignment.get(id)!;
    expect(new Set(rides.map((r) => routeOf(r.id))).size).toBe(1);
    expect(routeOf(101)).toBe(routeOf(102));
    expect(routeOf(103)).toBe(routeOf(104));
    expect(new Set([routeOf(1), routeOf(101), routeOf(103)]).size).toBe(3);
  });
});

describe('routes after the update to the new matching', () => {
  let ctx: TestApp;
  const ids: number[] = [];
  const day = 86_400;
  const t0 = Date.UTC(2026, 5, 1, 7) / 1000;

  const routeOf = (workoutId: number) =>
    (ctx.db.prepare('SELECT route_id FROM maps_workout_geo WHERE workout_id = ?').get(workoutId) as {
      route_id: number;
    }).route_id;
  const nameOf = (routeId: number) =>
    (ctx.db.prepare('SELECT custom_name FROM maps_routes WHERE id = ?').get(routeId) as
      | { custom_name: string | null }
      | undefined)?.custom_name;
  /** What the old matching made of the rides: each pair of them a route of its own (+ names). */
  const fragment = (names: (string | null)[]) => {
    const main = routeOf(ids[0]!);
    ctx.db.prepare('UPDATE maps_routes SET custom_name = ? WHERE id = ?').run(names[0] ?? null, main);
    const routes = [main];
    for (let k = 1; k < names.length; k++) {
      const id = Number(
        ctx.db
          .prepare("INSERT INTO maps_routes (athlete_id, sport, custom_name) VALUES (1, 'ride', ?)")
          .run(names[k] ?? null).lastInsertRowid,
      );
      routes.push(id);
      for (const w of ids.slice(2 * k, 2 * k + 2))
        ctx.db.prepare('UPDATE maps_workout_geo SET route_id = ? WHERE workout_id = ?').run(id, w);
    }
    return routes;
  };
  const rideRoutes = () =>
    ctx.db.prepare("SELECT id FROM maps_routes WHERE sport = 'ride' ORDER BY id").all() as { id: number }[];

  beforeAll(async () => {
    ctx = await makeApp();
    const variants = [
      offset(RIDE, 8),
      trim(offset(RIDE, -12), 120, 60),
      offset(RIDE, 15),
      trim(RIDE, 40, 140),
      trim(offset(RIDE, -6), 90, 0),
      sideStretch(offset(RIDE, 10), 0.6, 0.63, 90),
    ];
    variants.forEach((points, i) =>
      ids.push(
        insertWorkout(ctx.db, {
          sport: 'ride',
          startTs: t0 + i * day,
          track: trackAlong(points, { speed: 6 + i * 0.1, noiseM: 6, seed: 60 + i }),
        }),
      ),
    );
    await runMapsSteps(ctx.db, 'all');
  }, 60_000);

  afterAll(async () => {
    await ctx?.close();
  });

  it('puts every ride of the course on one route with its best time and trend', async () => {
    expect(new Set(ids.map(routeOf)).size).toBe(1);
    const list = (await ctx.app.inject({ url: '/api/maps/routes' })).json<MapsRoutesResponse>().items;
    expect(list.length).toBe(1);
    const route = list[0]!;
    expect(route.count).toBe(6);
    expect(route.kind).toBe('point_to_point');
    expect(route.distanceM).toBeGreaterThan(9000);
    expect(route.distanceM).toBeLessThan(10_500);
    expect(route.trend.length).toBe(6);
    expect(route.bestTimeS).toBeLessThanOrEqual(route.firstTimeS);
    const detail = (await ctx.app.inject({ url: `/api/maps/routes/${route.id}` })).json<MapsRouteDetail>();
    expect(detail.efforts.map((e) => e.workoutId).sort()).toEqual([...ids].sort());
  });

  it('merges the fragments of a rebuild into the route of most of them, with the name the athlete gave one', async () => {
    const [main, , named] = fragment([null, null, 'Commute']);
    expect(rideRoutes().length).toBe(3);
    await runMapsSteps(ctx.db, 'all');
    expect(new Set(ids.map(routeOf))).toEqual(new Set([main]));
    expect(rideRoutes()).toEqual([{ id: main }]);
    expect(nameOf(main)).toBe('Commute');
    expect(nameOf(named!)).toBeUndefined();
  });

  it('keeps the own name of the surviving route', async () => {
    const [main] = fragment(['Mine', 'Other', null]);
    await runMapsSteps(ctx.db, 'all');
    expect(new Set(ids.map(routeOf))).toEqual(new Set([main]));
    expect(nameOf(main)).toBe('Mine');
  });

  it('merges them the same way in the upgrade derive (every workout derived again)', async () => {
    const [main, , named] = fragment([null, null, 'Lake ride']);
    await runMapsSteps(ctx.db, ids);
    expect(new Set(ids.map(routeOf))).toEqual(new Set([main]));
    expect(rideRoutes()).toEqual([{ id: main }]);
    expect(nameOf(main)).toBe('Lake ride');
    expect(nameOf(named!)).toBeUndefined();
  });
});
