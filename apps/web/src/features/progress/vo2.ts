/**
 * The VO2max reference scale beside the VO2max chart: the norms of @cadence/shared (`vo2NormTable`, the same table
 * the server's fitness level comes from) laid out for one sex, with the athlete's age band and latest reading marked.
 */
import {
  PROGRESS_VO2_LEVELS,
  vo2Bands,
  vo2Level,
  vo2NormFor,
  vo2NormTable,
  type ProgressDayValue,
  type ProgressVo2Level,
  type ProgressVo2Norm,
} from '@cadence/shared';

export type Vo2Sex = 'male' | 'female' | 'other';
export const VO2_SEXES: Vo2Sex[] = ['male', 'female', 'other'];

/**
 * Where a value sits (0–1) on a scale that draws the five levels equally wide: each spans 20 percentiles. Inside a
 * level the position is linear; the open-ended poor and superior segments span as many ml/kg/min as their neighbour,
 * and values beyond them stay at the ends. A value on a boundary sits at the start of the higher level, as in
 * `vo2Level`.
 */
export function vo2ScalePosition(value: number, cut: readonly number[]): number {
  const [c0, c1, c2, c3] = cut as [number, number, number, number];
  const edges = [c0 - (c1 - c0), c0, c1, c2, c3, c3 + (c3 - c2)];
  let i = 0;
  while (i < 4 && value >= edges[i + 1]!) i++;
  const lo = edges[i]!;
  const hi = edges[i + 1]!;
  const within = hi > lo ? (value - lo) / (hi - lo) : 0;
  return Math.min(1, Math.max(0, (i + Math.min(1, Math.max(0, within))) / 5));
}

export interface Vo2Marker {
  value: number;
  day: string;
  level: ProgressVo2Level;
  /** 0–1 along the scale (`vo2ScalePosition`). */
  pos: number;
}

export interface Vo2NormView {
  /** The table shown: one sex, or 'other' = the mean of both. */
  sex: Vo2Sex;
  rows: { norm: ProgressVo2Norm; own: boolean }[];
  /** The athlete's age band in this table; null without an age. */
  own: ProgressVo2Norm | null;
  /** The latest reading on the athlete's band; null without an age or a reading. */
  marker: Vo2Marker | null;
}

export function vo2NormView(
  profile: { age: number | null; latest: ProgressDayValue | null },
  sex: Vo2Sex,
): Vo2NormView {
  const own = vo2NormFor(profile.age, sex);
  const rows = vo2NormTable(sex).map((norm) => ({ norm, own: own !== null && norm.minAge === own.minAge }));
  const latest = profile.latest;
  const marker =
    own && latest
      ? {
          value: latest.value,
          day: latest.day,
          level: vo2Level(latest.value, vo2Bands(own)),
          pos: vo2ScalePosition(latest.value, own.cut),
        }
      : null;
  return { sex, rows, own, marker };
}

/** The level whose lower bound is column `i` of a norm row (0 = fair … 3 = superior). */
export function levelAtCut(i: number): ProgressVo2Level {
  return PROGRESS_VO2_LEVELS[i + 1]!;
}
