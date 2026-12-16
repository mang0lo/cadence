/**
 * Route shapes: a compact signature of a GPS track, the "same course?" test between two signatures and the
 * greedy clustering that groups workouts into routes. Pure functions (no database), unit tested.
 *
 * A signature is the track resampled at equal fractions of its length, about every SIG_SPACING_M meters. Two workouts
 * follow the same route when they start and end within ROUTE_RADIUS_M of each other and are about equally long – the
 * ends anchor a route – and their paths stay in a corridor between them: every point of one is compared with the
 * line of the other (not with its nearest sample, so samples that do not line up cost nothing), the corridor widens
 * with the length (a long ride may take the other side of the road or the cycle path), and a few points may leave it
 * (a different turn somewhere, a GPS glitch). A reversed direction fails the comparison (unless the route is an
 * out-and-back, which is its own reverse) and therefore forms a separate route.
 */
import { haversine } from '../../lib/geo';

/** About one signature point every this many meters … */
export const SIG_SPACING_M = 40;
/** … but at least / at most this many points. */
export const SIG_MIN_POINTS = 50;
export const SIG_MAX_POINTS = 250;
/** Start and end of two workouts must be this close to belong to the same route. */
export const ROUTE_RADIUS_M = 200;
/** Allowed length difference: this fraction of the longer one plus LENGTH_SLACK_M (a later start, an earlier stop). */
export const LENGTH_TOLERANCE = 0.1;
export const LENGTH_SLACK_M = 100;
/** Tracks shorter than this do not form routes. */
export const MIN_ROUTE_M = 300;
/** Share of the points of either track that may leave the corridor. */
export const OUTSIDE_SHARE = 0.1;

export type RouteKind = 'loop' | 'out_and_back' | 'point_to_point';

export interface RouteSignature {
  lengthM: number;
  /** lat0, lon0, lat1, lon1, … (2 × sigPoints(lengthM) numbers; older signatures have 50 points) */
  pts: Float64Array;
}

/** Number of signature points of a track of this length. */
export const sigPoints = (lengthM: number): number =>
  Math.min(SIG_MAX_POINTS, Math.max(SIG_MIN_POINTS, Math.ceil(lengthM / SIG_SPACING_M) + 1));

/**
 * Resample a track to `n` points (default sigPoints of its length) at equal fractions of its length. `dist` is the
 * cumulative distance (m) per fix; when omitted it is computed from the coordinates. Returns null for tracks that are
 * too short.
 */
export function makeSignature(
  lat: ArrayLike<number>,
  lon: ArrayLike<number>,
  dist?: ArrayLike<number>,
  n?: number,
): RouteSignature | null {
  const m = Math.min(lat.length, lon.length);
  if (m < 2) return null;
  const cum = new Float64Array(m);
  for (let i = 1; i < m; i++) {
    cum[i] =
      dist && dist.length >= m
        ? dist[i]!
        : cum[i - 1]! + haversine(lat[i - 1]!, lon[i - 1]!, lat[i]!, lon[i]!);
  }
  // a stored distance stream can contain equal neighbours; keep it monotone
  for (let i = 1; i < m; i++) if (cum[i]! < cum[i - 1]!) cum[i] = cum[i - 1]!;
  const total = cum[m - 1]!;
  if (!(total >= MIN_ROUTE_M)) return null;
  n ??= sigPoints(total);
  const pts = new Float64Array(2 * n);
  let j = 0;
  for (let k = 0; k < n; k++) {
    const target = (total * k) / (n - 1);
    while (j < m - 2 && cum[j + 1]! < target) j++;
    const seg = cum[j + 1]! - cum[j]!;
    const f = seg > 0 ? Math.min(1, Math.max(0, (target - cum[j]!) / seg)) : 0;
    pts[2 * k] = lat[j]! + (lat[j + 1]! - lat[j]!) * f;
    pts[2 * k + 1] = lon[j]! + (lon[j + 1]! - lon[j]!) * f;
  }
  return { lengthM: total, pts };
}

const M_PER_DEG = 111_195;

/** Distance in meters between point i of `a` and point j of `b` (equirectangular, fine below a few km). */
function d(a: Float64Array, i: number, b: Float64Array, j: number): number {
  const dLat = (a[2 * i]! - b[2 * j]!) * M_PER_DEG;
  const dLon = (a[2 * i + 1]! - b[2 * j + 1]!) * M_PER_DEG * Math.cos((a[2 * i]! * Math.PI) / 180);
  return Math.sqrt(dLat * dLat + dLon * dLon);
}

export interface Similarity {
  match: boolean;
  /**
   * Mean distance in meters between the paths, each point counted at most with the corridor width (when the cheap
   * tests passed and the shape was compared to the end).
   */
  mean?: number;
  /** Share of the points (of the worse of the two tracks) outside the corridor. */
  outside?: number;
  reason?: 'length' | 'start' | 'end' | 'shape';
}

/**
 * Half width of the corridor (m) the paths of one route stay in: roads, their sides and cycle paths, GPS error. It
 * grows with the length: on a long ride the ends matter, not on which side of a road it went.
 */
export const corridorM = (lengthM: number): number => Math.min(125, Math.max(60, 25 + 0.004 * lengthM));

/** Planar x / y in meters (equirectangular around `lat0`). */
function planar(sig: RouteSignature, lat0: number): Float64Array {
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const out = new Float64Array(sig.pts.length);
  for (let i = 0; i < out.length; i += 2) {
    out[i] = sig.pts[i + 1]! * kx;
    out[i + 1] = sig.pts[i]! * M_PER_DEG;
  }
  return out;
}

/** Squared distance from point p to the segment a–b. */
function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = ax + t * dx - px;
  const ey = ay + t * dy - py;
  return ex * ex + ey * ey;
}

/**
 * One-sided comparison: every point of `a` against the line of `b` near the same fraction of the length (± `window`),
 * so the direction counts. Null as soon as more than `maxOutside` points are outside the corridor.
 */
function oneSided(
  a: Float64Array,
  b: Float64Array,
  window: number,
  corridor: number,
  maxOutside: number,
): { mean: number; outside: number } | null {
  const na = a.length / 2;
  const nb = b.length / 2;
  const c2 = corridor * corridor;
  let sum = 0;
  let outside = 0;
  for (let i = 0; i < na; i++) {
    const f = i / (na - 1);
    const lo = Math.max(0, Math.floor((f - window) * (nb - 1)));
    const hi = Math.min(nb - 2, Math.ceil((f + window) * (nb - 1)));
    const px = a[2 * i]!;
    const py = a[2 * i + 1]!;
    let best = Infinity;
    for (let j = lo; j <= hi; j++) {
      const v = segDist2(px, py, b[2 * j]!, b[2 * j + 1]!, b[2 * j + 2]!, b[2 * j + 3]!);
      if (v < best) best = v;
    }
    if (best >= c2) {
      if (++outside > maxOutside) return null;
      sum += corridor;
    } else sum += Math.sqrt(best);
  }
  return { mean: sum / na, outside: outside / na };
}

/** Do two signatures describe the same course in the same direction? */
export function compareSignatures(a: RouteSignature, b: RouteSignature): Similarity {
  const na = a.pts.length / 2;
  const nb = b.pts.length / 2;
  if (na < 2 || nb < 2) return { match: false, reason: 'shape' };
  const longer = Math.max(a.lengthM, b.lengthM);
  const shorter = Math.min(a.lengthM, b.lengthM);
  if (longer - shorter > LENGTH_TOLERANCE * longer + LENGTH_SLACK_M) return { match: false, reason: 'length' };
  if (d(a.pts, 0, b.pts, 0) > ROUTE_RADIUS_M) return { match: false, reason: 'start' };
  if (d(a.pts, na - 1, b.pts, nb - 1) > ROUTE_RADIUS_M) return { match: false, reason: 'end' };
  const corridor = corridorM(longer);
  // the same place lies at about the same fraction of both tracks; it moves by a later start or a different turn
  const window = Math.min(0.25, 0.05 + ROUTE_RADIUS_M / shorter);
  const lat0 = a.pts[0]!;
  const pa = planar(a, lat0);
  const pb = planar(b, lat0);
  const ab = oneSided(pa, pb, window, corridor, Math.floor(OUTSIDE_SHARE * na));
  const ba = ab && oneSided(pb, pa, window, corridor, Math.floor(OUTSIDE_SHARE * nb));
  if (!ab || !ba) return { match: false, reason: 'shape' };
  const mean = Math.max(ab.mean, ba.mean);
  const outside = Math.max(ab.outside, ba.outside);
  // inside the corridor the paths run close together: on average within half its width
  const match = mean <= corridor / 2;
  return { match, mean, outside, ...(match ? {} : { reason: 'shape' as const }) };
}

/** Loop (back near the start), out-and-back (its second half retraces the first) or point-to-point. */
export function routeKind(sig: RouteSignature): RouteKind {
  const n = sig.pts.length / 2;
  const closed = d(sig.pts, 0, sig.pts, n - 1) <= ROUTE_RADIUS_M;
  if (!closed) return 'point_to_point';
  // palindromic path: point i ≈ point n-1-i
  let sum = 0;
  for (let i = 0; i < n; i++) sum += d(sig.pts, i, sig.pts, n - 1 - i);
  const tol = Math.min(120, Math.max(40, 0.012 * sig.lengthM));
  return sum / n <= tol ? 'out_and_back' : 'loop';
}

// ---------------------------------------------------------------------------------------------------------------
// Clustering
// ---------------------------------------------------------------------------------------------------------------

export interface RouteRep {
  /** Existing route id (> 0). */
  id: number;
  sport: string;
  sig: RouteSignature;
}

export interface ShapedWorkout {
  id: number;
  sport: string;
  sig: RouteSignature;
}

export interface Clustering {
  /** workout id → route id (existing ids > 0, new routes get ids −1, −2, …). */
  assignment: Map<number, number>;
  /** new route id (< 0) → the workout that founded it (its representative). */
  founders: Map<number, number>;
}

/**
 * Greedy, order dependent clustering: every workout (callers pass them in chronological order) joins the best
 * matching route of the same sport – the one with the smallest mean deviation from its representative – or founds a
 * new route. `existing` are the representatives of routes that already exist (incremental runs).
 */
export function assignRoutes(existing: RouteRep[], workouts: ShapedWorkout[]): Clustering {
  const reps: RouteRep[] = [...existing];
  const assignment = new Map<number, number>();
  const founders = new Map<number, number>();
  let nextNew = -1;
  const bySport = new Map<string, RouteRep[]>();
  const add = (r: RouteRep) => {
    const list = bySport.get(r.sport);
    if (list) list.push(r);
    else bySport.set(r.sport, [r]);
  };
  reps.forEach(add);
  for (const w of workouts) {
    let best: RouteRep | null = null;
    let bestMean = Infinity;
    for (const r of bySport.get(w.sport) ?? []) {
      const s = compareSignatures(w.sig, r.sig);
      if (s.match && s.mean! < bestMean) {
        best = r;
        bestMean = s.mean!;
      }
    }
    if (best) assignment.set(w.id, best.id);
    else {
      const id = nextNew--;
      founders.set(id, w.id);
      assignment.set(w.id, id);
      add({ id, sport: w.sport, sig: w.sig });
    }
  }
  return { assignment, founders };
}

/**
 * Keep route ids (and with them user renames) stable across a full rebuild: every new cluster takes over the old route
 * it shares the most workouts with, biggest clusters first; a route is only taken over once.
 * Returns new route id (< 0) → old route id.
 */
export function matchOldRoutes(
  newAssignment: Map<number, number>,
  oldAssignment: Map<number, number | null>,
  canReuse: (newId: number, oldId: number) => boolean = () => true,
): Map<number, number> {
  const overlap = new Map<number, Map<number, number>>(); // new → (old → shared workouts)
  const size = new Map<number, number>();
  for (const [w, nr] of newAssignment) {
    size.set(nr, (size.get(nr) ?? 0) + 1);
    const old = oldAssignment.get(w);
    if (old == null) continue;
    let m = overlap.get(nr);
    if (!m) overlap.set(nr, (m = new Map()));
    m.set(old, (m.get(old) ?? 0) + 1);
  }
  const claimed = new Set<number>();
  const out = new Map<number, number>();
  const order = [...size.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]).map(([id]) => id);
  for (const nr of order) {
    const cands = [...(overlap.get(nr) ?? [])].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const pick = cands.find(([old]) => !claimed.has(old) && canReuse(nr, old));
    if (pick) {
      claimed.add(pick[0]);
      out.set(nr, pick[0]);
    }
  }
  return out;
}

