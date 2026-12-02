/**
 * Helpers for GPS tracks in several parts (see WorkoutStreams.breaks): a workout paused in one town and continued
 * in another (train, car) has a jump in its track that is neither distance nor climbing. Likewise the lift rides of a
 * ski day (see WorkoutStreams.lifts) are neither distance, moving time nor climbing.
 */

/** [start, end) index ranges of the parts of a track of n points split at `breaks`. */
export function trackParts(n: number, breaks: ArrayLike<number> | undefined | null): [number, number][] {
  const out: [number, number][] = [];
  let a = 0;
  for (let i = 0; i < (breaks?.length ?? 0); i++) {
    const b = breaks![i]!;
    if (b > a && b < n) {
      out.push([a, b]);
      a = b;
    }
  }
  if (n > a) out.push([a, n]);
  return out;
}

/**
 * Elevation without the jumps between track parts: every later part is shifted so the profile continues where the
 * previous part ended. Grades and climbs then only see height differences within a part. With `lifts` (see
 * WorkoutStreams.lifts) the profile also stays level along every lift ride and goes on from its bottom. NaN/null stay
 * missing.
 */
export function stitchElevation(
  ele: ArrayLike<number | null>,
  breaks: ArrayLike<number> | undefined | null,
  lifts?: ArrayLike<readonly [number, number]> | null,
): Float64Array {
  const n = ele.length;
  const out = Float64Array.from({ length: n }, (_, i) => {
    const v = ele[i];
    return v === null || v === undefined ? NaN : v;
  });
  if (!breaks?.length && !lifts?.length) return out;
  let offset = 0;
  let lastValid = NaN;
  const isBreak = new Set(Array.from(breaks ?? []));
  const onLift = liftSegments(n, lifts);
  for (let i = 0; i < n; i++) {
    const v = out[i]!;
    if (isBreak.has(i) && v === v && lastValid === lastValid) offset = lastValid - v;
    else if (isBreak.has(i) && v !== v) {
      // the part starts without elevation: align at its first valid value
      let j = i + 1;
      while (j < n && out[j] !== out[j]) j++;
      if (j < n && lastValid === lastValid) offset = lastValid - out[j]!;
    } else if (onLift[i] && v === v && lastValid === lastValid) offset = lastValid - v;
    if (v === v) {
      out[i] = v + offset;
      lastValid = out[i]!;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lift rides (lift-served sports, SportInfo.lifts)
// ---------------------------------------------------------------------------

/**
 * 1 for every sample i whose segment (i−1 → i) is part of a lift ride, else 0. A ride [start, end) (see
 * WorkoutStreams.lifts) holds the samples start … end−1, so its segments end at start+1 … end−1.
 */
export function liftSegments(n: number, lifts: ArrayLike<readonly [number, number]> | undefined | null): Uint8Array {
  const out = new Uint8Array(n);
  for (let k = 0; k < (lifts?.length ?? 0); k++) {
    const [s, e] = lifts![k]!;
    for (let i = Math.max(1, s + 1); i < Math.min(n, e); i++) out[i] = 1;
  }
  return out;
}

/**
 * [start, end) index ranges of the track without its lift rides: the parts of trackParts cut at every lift. A piece
 * ends with the bottom sample of the lift after it and starts with the top sample of the lift before it, so the pieces
 * hold every segment that is not on a lift; pieces without a segment are left out. Without lifts: trackParts.
 */
export function trackPieces(
  n: number,
  breaks: ArrayLike<number> | undefined | null,
  lifts: ArrayLike<readonly [number, number]> | undefined | null,
): [number, number][] {
  const parts = trackParts(n, breaks);
  if (!lifts?.length) return parts;
  const sorted = Array.from(lifts).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of parts) {
    let cur = a;
    for (const [s, e] of sorted) {
      const ls = Math.max(s, a);
      const le = Math.min(e, b);
      if (le - ls < 2 || ls < cur) continue;
      if (ls + 1 - cur >= 2) out.push([cur, ls + 1]);
      cur = le - 1;
    }
    if (b - cur >= 2) out.push([cur, b]);
  }
  return out;
}

/** Thresholds of detectLifts (defaults: LIFT_DEFAULTS). */
export interface LiftOptions {
  /** Indices where a new part of the track starts (WorkoutStreams.breaks): a ride never spans one. */
  breaks?: ArrayLike<number> | null;
  /** Cumulative distance along the track (m), lift rides included: a lift moves along, `minAlongSpeed` at least. */
  dist?: ArrayLike<number> | null;
  /** Least vertical speed (m/s) of a ride, stops on the lift left out. Skinning up (0.1–0.3 m/s) stays below. */
  minRate?: number;
  /** Shortest ride (s). */
  minDurationS?: number;
  /** Least height gained (m). */
  minGainM?: number;
  /** Longest stop (s) that keeps one ride, as long as the elevation does not drop meanwhile. */
  maxStopS?: number;
  /** Least average speed along the track (m/s) when `dist` is given: an altimeter drifting while standing is no ride. */
  minAlongSpeed?: number;
}

export const LIFT_DEFAULTS: Required<Omit<LiftOptions, 'breaks' | 'dist'>> = {
  minRate: 0.4,
  minDurationS: 60,
  minGainM: 40,
  maxStopS: 180,
  minAlongSpeed: 0.5,
};

/** The elevation is smoothed over ±10 s and the vertical speed taken over ±15 s around each sample. */
const LIFT_SMOOTH_S = 10;
const LIFT_RATE_S = 15;
/** Two rising stretches stay one ride when the elevation between them drops by at most this much (m) … */
const LIFT_DROP_M = 8;
/** … and the time between them that stays level (vertical speed within ±0.1 m/s) is a stop, not part of the speed. */
const LIFT_STOP_RATE = 0.1;
/** Bottom and top of a ride: the last sample near its lowest and the first near its highest point (m). */
const LIFT_EDGE_M = 1;

/** Centered moving average over ±halfS seconds of a series without NaN. */
function smoothByTime(t: Float64Array, v: Float64Array, halfS: number): Float64Array {
  const n = v.length;
  const out = new Float64Array(n);
  let lo = 0;
  let hi = -1;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    while (hi + 1 < n && t[hi + 1]! <= t[i]! + halfS) sum += v[++hi]!;
    while (t[lo]! < t[i]! - halfS) sum -= v[lo++]!;
    out[i] = sum / (hi - lo + 1);
  }
  return out;
}

/**
 * Lift rides in the track of a lift-served sport, as [start, end) sample ranges: samples start … end−1 ride the lift,
 * from the bottom station (start) to the top (end − 1). A ride climbs faster than a person does — `minRate` m/s on
 * average (stops on the lift left out) for at least `minDurationS` and `minGainM` — judged on the elevation smoothed
 * over ±10 s, so altimeter or GPS noise, a chairlift standing still for a while or a short uphill bit of a run change
 * nothing. Skinning or hiking up, a flat traverse and a car park stay part of the track. Rides never span a break.
 */
export function detectLifts(
  t: ArrayLike<number>,
  ele: ArrayLike<number | null>,
  opts: LiftOptions = {},
): [number, number][] {
  const minRate = opts.minRate ?? LIFT_DEFAULTS.minRate;
  const minDurationS = opts.minDurationS ?? LIFT_DEFAULTS.minDurationS;
  const minGainM = opts.minGainM ?? LIFT_DEFAULTS.minGainM;
  const maxStopS = opts.maxStopS ?? LIFT_DEFAULTS.maxStopS;
  const minAlong = opts.minAlongSpeed ?? LIFT_DEFAULTS.minAlongSpeed;
  const n = Math.min(t.length, ele.length);
  const dist = opts.dist && opts.dist.length >= n ? opts.dist : null;
  const out: [number, number][] = [];
  for (const [a, b] of trackParts(n, opts.breaks)) {
    const m = b - a;
    if (m < 3 || !(t[b - 1]! - t[a]! >= minDurationS)) continue;
    const tt = new Float64Array(m);
    const raw = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      tt[i] = t[a + i]!;
      const v = ele[a + i];
      raw[i] = v === null || v === undefined || !Number.isFinite(v) ? NaN : v;
    }
    // hold the last (before the first: the first) known elevation over gaps
    let last = NaN;
    for (let i = 0; i < m; i++) {
      if (raw[i] === raw[i]) last = raw[i]!;
      else raw[i] = last;
    }
    let next = NaN;
    for (let i = m - 1; i >= 0; i--) {
      if (raw[i] === raw[i]) next = raw[i]!;
      else raw[i] = next;
    }
    if (raw[0] !== raw[0]) continue;
    const es = smoothByTime(tt, raw, LIFT_SMOOTH_S);
    // rising: the vertical speed over ±15 s reaches 3/4 of minRate (the average of a whole ride is checked below)
    const rate = new Float64Array(m);
    const rising = new Uint8Array(m);
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < m; i++) {
      while (tt[lo]! < tt[i]! - LIFT_RATE_S) lo++;
      if (hi < i) hi = i;
      while (hi + 1 < m && tt[hi + 1]! <= tt[i]! + LIFT_RATE_S) hi++;
      const p = lo < i ? lo : Math.max(0, i - 1);
      const q = hi > i ? hi : Math.min(m - 1, i + 1);
      const dt = tt[q]! - tt[p]!;
      rate[i] = dt > 0 ? (es[q]! - es[p]!) / dt : 0;
      if (rate[i]! >= 0.75 * minRate) rising[i] = 1;
    }
    // stretches of rising samples, one ride across a stop or a dip of the noise
    const rides: { s: number; e: number; stopS: number }[] = [];
    for (let i = 0; i < m; i++) {
      if (!rising[i]) continue;
      let j = i;
      while (j + 1 < m && rising[j + 1]) j++;
      const prev = rides[rides.length - 1];
      if (prev && tt[i]! - tt[prev.e]! <= maxStopS) {
        let peak = -Infinity;
        let drop = 0;
        let stopS = 0;
        for (let k = prev.e; k <= i; k++) {
          peak = Math.max(peak, es[k]!);
          drop = Math.max(drop, peak - es[k]!);
          if (k < i && Math.abs(rate[k]!) <= LIFT_STOP_RATE) stopS += tt[k + 1]! - tt[k]!;
        }
        if (drop <= LIFT_DROP_M) {
          prev.stopS += stopS;
          prev.e = j;
          i = j;
          continue;
        }
      }
      rides.push({ s: i, e: j, stopS: 0 });
      i = j;
    }
    // each ride from the bottom near the start of its stretch to the top near its end
    let floor = 0;
    for (const r of rides) {
      if (r.e < floor) continue;
      let k0 = Math.max(floor, r.s);
      while (k0 > floor && tt[k0 - 1]! >= tt[r.s]! - LIFT_RATE_S) k0--;
      let k1 = k0;
      while (k1 < r.e && tt[k1 + 1]! <= tt[r.s]! + LIFT_RATE_S) k1++;
      let min = Infinity;
      for (let k = k0; k <= k1; k++) min = Math.min(min, es[k]!);
      let bottom = k1;
      while (bottom > k0 && es[bottom]! > min + LIFT_EDGE_M) bottom--;
      let k2 = r.e;
      while (k2 > bottom + 1 && tt[k2 - 1]! >= tt[r.e]! - LIFT_RATE_S) k2--;
      let k3 = r.e;
      while (k3 + 1 < m && tt[k3 + 1]! <= tt[r.e]! + LIFT_RATE_S) k3++;
      let max = -Infinity;
      for (let k = k2; k <= k3; k++) max = Math.max(max, es[k]!);
      let top = k2;
      while (top < k3 && es[top]! < max - LIFT_EDGE_M) top++;
      if (top <= bottom) continue;
      const durationS = tt[top]! - tt[bottom]!;
      const gain = es[top]! - es[bottom]!;
      const along = dist ? dist[a + top]! - dist[a + bottom]! : Infinity;
      if (
        durationS >= minDurationS &&
        gain >= minGainM &&
        gain / Math.max(1, durationS - r.stopS) >= minRate &&
        !(along < minAlong * durationS)
      ) {
        out.push([a + bottom, a + top + 1]);
        floor = top + 1;
      }
    }
  }
  return out;
}
