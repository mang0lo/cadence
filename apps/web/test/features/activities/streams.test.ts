/**
 * Stream math of the activity page (apps/web/src/features/activities/lib/streams.ts): track breaks — a workout paused
 * in one place and continued elsewhere — are never interpolated across and are no climb.
 */
import { describe, expect, it } from 'vitest';
import type { WorkoutStreams } from '@cadence/shared';
import { positionAt, rangeStats, valueAtNoBreak } from '@/features/activities/lib/streams';
import { prep, synth } from './synth';

/** `s` with every elevation from sample `from` on raised by `m` (the new part starts higher up, e.g. a cable car). */
function lift(s: WorkoutStreams, from: number, m: number): WorkoutStreams {
  return { ...s, ele: s.ele!.map((e, i) => (i >= from && e !== null ? e + m : e)) };
}

describe('streams: positions on a track break', () => {
  it('stays at the last fix before the jump instead of placing the athlete on it', () => {
    const P = prep(synth(1000, { breakAt: 500, jumpM: 5000 }));
    expect(positionAt(P, 499.5)).toEqual([P.lon![499], P.lat![499]]);
    expect(positionAt(P, 500)).toEqual([P.lon![500], P.lat![500]]);
    // within a part it interpolates as before
    const mid = positionAt(P, 200.5)!;
    expect(mid[0]).toBeCloseTo((P.lon![200]! + P.lon![201]!) / 2, 12);
    expect(valueAtNoBreak(P.lat, 499.5, P.breaks)).toBe(P.lat![499]);
    expect(positionAt(prep(synth(100, { gps: false })), 10)).toBeNull();
  });
});

describe('streams: range statistics across a track break', () => {
  it('counts no climbing for the height difference between two parts', () => {
    // flat in both parts; the second part starts 700 m higher
    const P = prep(lift(synth(1000, { breakAt: 500, jumpM: 5000 }), 500, 700));
    const s = rangeStats(P, 0, 1000, 'hike');
    expect(s.gainM).toBe(0);
    expect(s.lossM).toBe(0);
    expect(s.avgGrade).toBeCloseTo(0, 12);
    expect(s.distanceM).toBeCloseTo(2997, 6); // 3 m/s; the jump adds no distance
  });

  it('counts no descent for a part that starts lower', () => {
    const P = prep(lift(synth(1000, { breakAt: 500, jumpM: 5000 }), 500, -300));
    const s = rangeStats(P, 100, 900, 'hike');
    expect(s.gainM).toBe(0);
    expect(s.lossM).toBe(0);
    expect(s.avgGrade).toBeCloseTo(0, 12);
  });

  it('still counts the climbs within each part', () => {
    // 5 % up in both parts (+0.15 m per second at 3 m/s); the second part starts 700 m higher
    const P = prep(lift(synth(1000, { breakAt: 500, jumpM: 5000, ele: (d) => 200 + 0.05 * d }), 500, 700));
    const s = rangeStats(P, 0, 1000, 'hike');
    // 499 s of climbing before the break and 500 s after it; the hysteresis loses less than 2 m per part
    expect(s.gainM!).toBeGreaterThan(0.15 * 999 - 4);
    expect(s.gainM!).toBeLessThanOrEqual(0.15 * 999 + 1e-9);
    expect(s.lossM).toBe(0);
    expect(s.avgGrade!).toBeCloseTo(0.05, 3);
    // a selection inside one part is unchanged
    const inner = rangeStats(P, 100, 400, 'hike');
    expect(inner.gainM!).toBeGreaterThan(0.15 * 300 - 2);
    expect(inner.gainM!).toBeLessThanOrEqual(0.15 * 300 + 1e-9);
    expect(inner.avgGrade!).toBeCloseTo(0.05, 6);
  });

  it('matches the plain computation without breaks', () => {
    const P = prep(synth(600, { ele: (d) => 200 + 10 * Math.sin(d / 200) }));
    const s = rangeStats(P, 0, 600, 'run');
    expect(s.gainM!).toBeGreaterThan(0);
    expect(s.lossM!).toBeGreaterThan(0);
    expect(s.avgGrade!).toBeCloseTo((P.ele![600]! - P.ele![0]!) / s.distanceM!, 12);
  });
});

describe('streams: lift rides of a ski day', () => {
  /** 100 s down a run (−1 m/s, 10 m/s), 200 s up a chairlift (+1.5 m/s, distance standing still), 100 s down again. */
  function skiStreams(): WorkoutStreams {
    const t: number[] = [];
    const ele: number[] = [];
    const dist: number[] = [];
    const moving: number[] = [];
    let z = 1500;
    let d = 0;
    for (let i = 0; i <= 400; i++) {
      const onLift = i > 100 && i <= 300;
      if (i > 0) {
        z += onLift ? 1.5 : -1;
        d += onLift ? 0 : 10;
      }
      t.push(i);
      ele.push(z);
      dist.push(d);
      moving.push(i > 0 && !onLift ? 1 : 0);
    }
    return { t, ele, dist, moving, speed: t.map(() => 10), lifts: [[100, 301]] };
  }

  it('counts no climbing on the lift and no lift ride as a stop', () => {
    const P = prep(skiStreams());
    expect(P.lifts).toEqual([[100, 301]]);
    expect(P.pauses).toEqual([]);
    const r = rangeStats(P, 0, 400, 'alpine_ski');
    expect(r.gainM).toBeLessThan(3);
    // 2 × 100 m down, the elevation smoothed within each run as the activity's own descent
    expect(r.lossM).toBeGreaterThan(185);
    expect(r.lossM).toBeLessThanOrEqual(200);
    expect(r.distanceM).toBe(2000);
    expect(r.movingS).toBe(200);
    // the grade never goes up: the lift is no slope of the run
    expect(Math.max(...P.grade!)).toBeLessThan(0.02);
  });

  it('counts no altimeter noise of a run as climbing, as the activity’s own gain', () => {
    const s = skiStreams();
    // ±1.5 m from sample to sample: raw values would swing 3 m up and down every second
    const noisy = { ...s, ele: s.ele!.map((z, i) => z! + (i % 2 ? 1.5 : -1.5)) };
    const r = rangeStats(prep(noisy), 300, 400, 'alpine_ski');
    expect(r.gainM).toBeLessThan(3);
    expect(r.lossM).toBeGreaterThan(90);
    expect(r.lossM).toBeLessThanOrEqual(103);
  });
});
