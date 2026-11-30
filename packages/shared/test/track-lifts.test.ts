import { describe, expect, it } from 'vitest';
import { LIFT_SPORTS, detectLifts, liftSegments, liftServed, stitchElevation, trackParts, trackPieces } from '../src';

/** Deterministic noise (mulberry32 + Box–Muller). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return { next, gauss: () => Math.sqrt(-2 * Math.log(next() || 1e-12)) * Math.cos(2 * Math.PI * next()) };
}

/** One stretch of a profile: `s` seconds at vertical speed `vz` (m/s, < 0 = down) and speed along `vh` (m/s). */
interface Leg {
  s: number;
  vz: number;
  vh: number;
  lift?: boolean;
}

/**
 * A sampled profile (every `dt` s, or 1–`jitter` s apart) with Gaussian elevation noise; `lifts` are the true sample
 * ranges of the legs marked as lift.
 */
function profile(legs: Leg[], o: { dt?: number; jitter?: number; noise?: number; seed?: number; ele0?: number } = {}) {
  const r = rng(o.seed ?? 7);
  const t: number[] = [];
  const ele: number[] = [];
  const dist: number[] = [];
  const lifts: [number, number][] = [];
  let time = 0;
  let z = o.ele0 ?? 1500;
  let d = 0;
  for (const leg of legs) {
    const first = t.length;
    const end = time + leg.s;
    while (time < end) {
      t.push(time);
      ele.push(z + (o.noise ?? 1.5) * r.gauss());
      dist.push(d);
      const step = o.jitter ? 1 + Math.floor(r.next() * o.jitter) : (o.dt ?? 1);
      const dt = Math.min(step, end - time);
      time += dt;
      z += leg.vz * dt;
      d += leg.vh * dt;
    }
    // from the leg's first sample (the bottom) to the next leg's first (the top)
    if (leg.lift) lifts.push([first, t.length + 1]);
  }
  t.push(time);
  ele.push(z);
  dist.push(d);
  return { t, ele, dist, lifts };
}

const run = (s: number, vz = -1.2, vh = 9): Leg => ({ s, vz, vh });
const chairlift = (s: number, vz = 1.6, vh = 4.5): Leg => ({ s, vz, vh, lift: true });

/** Every detected ride matches one true ride within `tolS` seconds at both ends. */
function expectRides(found: [number, number][], truth: [number, number][], t: number[], tolS = 20) {
  expect(found.length, JSON.stringify(found)).toBe(truth.length);
  found.forEach(([s, e], k) => {
    const [ts, te] = truth[k]!;
    expect(Math.abs(t[s]! - t[ts]!), `start of ride ${k}`).toBeLessThanOrEqual(tolS);
    expect(Math.abs(t[e - 1]! - t[te - 1]!), `end of ride ${k}`).toBeLessThanOrEqual(tolS);
  });
}

describe('lift-served sports', () => {
  it('are alpine skiing and snowboarding, not the human-powered snow sports', () => {
    expect([...LIFT_SPORTS].sort()).toEqual(['alpine_ski', 'snowboard']);
    expect(liftServed('alpine_ski')).toBe(true);
    expect(liftServed('nordic_ski')).toBe(false);
    expect(liftServed('snow_sports')).toBe(false);
    expect(liftServed('toString')).toBe(false);
  });
});

describe('detectLifts', () => {
  it('finds a chairlift between two runs, from the bottom station to the top', () => {
    const p = profile([run(400), { s: 40, vz: 0, vh: 0.3 }, chairlift(420), { s: 30, vz: 0, vh: 0.5 }, run(450)]);
    expectRides(detectLifts(p.t, p.ele, { dist: p.dist }), p.lifts, p.t);
  });

  it('finds a gondola, a T-bar and a slow chairlift in one day', () => {
    const p = profile(
      [
        run(300),
        { s: 540, vz: 3.5, vh: 5.5, lift: true }, // gondola
        run(600, -1.5, 10),
        { s: 280, vz: 0.9, vh: 2.6, lift: true }, // T-bar
        run(200, -1, 8),
        { s: 600, vz: 0.6, vh: 2.2, lift: true }, // old fixed-grip chair
        run(400),
      ],
      { seed: 3, noise: 2 },
    );
    expectRides(detectLifts(p.t, p.ele, { dist: p.dist }), p.lifts, p.t);
  });

  it('keeps one ride when the chairlift stops for a while', () => {
    const p = profile([run(300), chairlift(200), { s: 100, vz: 0, vh: 0 }, chairlift(220), run(300)], { seed: 11 });
    const found = detectLifts(p.t, p.ele, { dist: p.dist });
    expectRides(found, [[p.lifts[0]![0], p.lifts[1]![1]]], p.t);
  });

  it('keeps a slow T-bar that stops for two minutes a ride (the stop is not part of its vertical speed)', () => {
    const lift = { s: 150, vz: 0.55, vh: 2, lift: true };
    const p = profile([run(300), lift, { s: 110, vz: 0, vh: 0 }, lift, run(300)], { seed: 5 });
    expect(detectLifts(p.t, p.ele, { dist: p.dist })).toHaveLength(1);
  });

  it('splits two lifts with a descent between them', () => {
    const p = profile([run(200), chairlift(300), run(25, -1, 8), chairlift(300), run(300)], { seed: 9 });
    expectRides(detectLifts(p.t, p.ele, { dist: p.dist }), p.lifts, p.t);
  });

  it('finds lifts in sparse, irregular samples with missing elevations', () => {
    const p = profile([run(500), chairlift(480), run(500), { s: 420, vz: 2.5, vh: 5, lift: true }, run(400)], {
      jitter: 8,
      seed: 21,
    });
    const ele: (number | null)[] = p.ele.map((v, i) => (i % 17 === 5 ? null : v));
    expectRides(detectLifts(p.t, ele, { dist: p.dist }), p.lifts, p.t, 25);
  });

  it('never takes skinning up (0.1–0.3 m/s) for a lift, with rests and noise', () => {
    const legs: Leg[] = [];
    for (let k = 0; k < 6; k++) legs.push({ s: 600, vz: 0.1 + k * 0.04, vh: 0.9 }, { s: 60, vz: 0, vh: 0 });
    const p = profile(legs, { noise: 2.5, seed: 13 });
    expect(detectLifts(p.t, p.ele, { dist: p.dist })).toEqual([]);
    // a fast athlete
    const fast = profile([{ s: 1500, vz: 0.33, vh: 1.1 }], { noise: 2, seed: 17 });
    expect(detectLifts(fast.t, fast.ele, { dist: fast.dist })).toEqual([]);
  });

  it('never takes a flat traverse or a short uphill bit inside a run for a lift', () => {
    const p = profile(
      [run(200), { s: 600, vz: 0, vh: 5 }, run(120), { s: 25, vz: 0.8, vh: 6 }, run(150), { s: 50, vz: 0.5, vh: 3 }, run(100)],
      { noise: 3, seed: 23 },
    );
    expect(detectLifts(p.t, p.ele, { dist: p.dist })).toEqual([]);
  });

  it('never takes an altimeter drifting while standing for a lift when the distance is known', () => {
    const p = profile([run(200), { s: 150, vz: 0.5, vh: 0 }, run(200)], { seed: 29 });
    expect(detectLifts(p.t, p.ele, { dist: p.dist })).toEqual([]);
    expect(detectLifts(p.t, p.ele)).toHaveLength(1);
  });

  it('never lets a ride span a track break', () => {
    const p = profile([run(200), chairlift(600), run(200)], { seed: 31 });
    const brk = Math.round((p.lifts[0]![0] + p.lifts[0]![1]) / 2);
    const found = detectLifts(p.t, p.ele, { dist: p.dist, breaks: [brk] });
    expect(found.length).toBeGreaterThan(0);
    for (const [s, e] of found) expect(e <= brk || s >= brk, `${s}–${e} spans ${brk}`).toBe(true);
  });

  it('needs a ride of at least a minute and 40 m', () => {
    const p = profile([run(200), chairlift(40, 2, 5), run(200)], { seed: 37, noise: 0.5 });
    expect(detectLifts(p.t, p.ele, { dist: p.dist })).toEqual([]);
    expect(detectLifts([0, 1], [1, 2])).toEqual([]);
    expect(detectLifts([0, 100, 200, 300], [null, null, null, null])).toEqual([]);
  });
});

describe('track pieces without lifts', () => {
  const lifts: [number, number][] = [
    [3, 7],
    [10, 13],
  ];

  it('mark the segments of every ride', () => {
    expect(Array.from(liftSegments(15, lifts))).toEqual([0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0]);
    expect(Array.from(liftSegments(4, null))).toEqual([0, 0, 0, 0]);
  });

  it('keep every segment that is not on a lift, cut at breaks too', () => {
    expect(trackPieces(15, [], lifts)).toEqual([
      [0, 4],
      [6, 11],
      [12, 15],
    ]);
    expect(trackPieces(15, [8], lifts)).toEqual([
      [0, 4],
      [6, 8],
      [8, 11],
      [12, 15],
    ]);
    expect(trackPieces(15, [8], undefined)).toEqual(trackParts(15, [8]));
    // a ride at the very start or end leaves no piece of a single sample
    expect(trackPieces(6, [], [[0, 3]])).toEqual([[2, 6]]);
    expect(trackPieces(6, [], [[3, 6]])).toEqual([[0, 4]]);
  });

  it('stitch the elevation level along a ride and go on from its bottom', () => {
    const ele = [100, 90, 80, 80, 150, 220, 280, 270, 260];
    expect(Array.from(stitchElevation(ele, [], [[3, 7]]))).toEqual([100, 90, 80, 80, 80, 80, 80, 70, 60]);
    // without lifts and breaks nothing changes
    expect(Array.from(stitchElevation(ele, [], []))).toEqual(ele);
  });
});
