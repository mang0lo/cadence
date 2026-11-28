import { shiftDay, sportInfo, type HealthBest, type HealthHighlight, type HealthHighlightsResponse } from '@cadence/shared';
import { all, type Db } from '../../db/db';
import { computeBests, loadBestsInput, type BestsInput } from './bests';
import {
  BASELINE_DAYS,
  BEST_MIN_HISTORY_DAYS,
  BEST_RECENT_DAYS,
  BEST_SCORE,
  DEVIATION_KEYS,
  TREND_HIGHLIGHT_EFFECT,
  VOLUME_BASE_DAYS,
  VOLUME_MAX_SPORTS,
  VOLUME_MIN_BASE_ACTIVITIES,
  VOLUME_MIN_CHANGE,
  VOLUME_RECENT_DAYS,
  deviationOf,
  rankHighlights,
  toneOf,
  volumeChange,
} from './highlights';
import { TREND_BETTER, loadTrendSeries, trendOf, type TrendSeries } from './trends';

/**
 * Highlights: the few significant findings of the health and training data (rules in highlights.ts), as message keys
 * with canonical values. Computed on read; the dashboard widget and "What's new" after an import show them.
 */

/** Deviations of the latest weeks from the usual, and 90-day trends of a full standard deviation. */
export function trendHighlights(loaded: TrendSeries): HealthHighlight[] {
  const out: HealthHighlight[] = [];
  for (const m of loaded.measures) {
    const better = TREND_BETTER[m.key];
    const { end, points } = m.series;
    if (DEVIATION_KEYS.includes(m.key)) {
      const from = shiftDay(end, -(BASELINE_DAYS - 1));
      const d = deviationOf(points.filter((p) => p.day >= from && p.day <= end), end);
      if (d)
        out.push({
          id: `deviation:${m.key}`,
          kind: 'deviation',
          message: d.direction === 'down' ? 'deviationBelow' : 'deviationAbove',
          key: m.key,
          metric: m.series.metric,
          tone: toneOf(d.direction, better),
          score: Math.abs(d.diff) / d.sd,
          day: end,
          values: { diff: d.diff, usual: d.usual, weeks: d.weeks, fromDay: d.fromDay },
        });
    }
    const t = trendOf(m);
    if (t.effect !== null && Math.abs(t.effect) >= TREND_HIGHLIGHT_EFFECT && t.diff !== null) {
      const direction = t.effect > 0 ? 'up' : 'down';
      out.push({
        id: `trend:${m.key}`,
        kind: 'trend',
        message: direction === 'up' ? 'trendUp' : 'trendDown',
        key: m.key,
        metric: t.metric,
        tone: toneOf(direction, better),
        score: Math.abs(t.effect),
        day: t.toDay,
        values: {
          recent: t.recent,
          baseline: t.baseline,
          diff: t.diff,
          hrLo: t.hrBand?.lo ?? null,
          hrHi: t.hrBand?.hi ?? null,
        },
      });
    }
  }
  return out;
}

interface VolumeRow {
  sport: string;
  n: number;
  distance_m: number;
  moving_s: number;
}

const volumeBetween = (db: Db, athleteId: number, from: string, to: string): Map<string, VolumeRow> =>
  new Map(
    all<VolumeRow>(
      db,
      `SELECT sport, SUM(count) AS n, SUM(distance_m) AS distance_m, SUM(moving_s) AS moving_s FROM daily_activity
       WHERE athlete_id = ? AND day >= ? AND day <= ? GROUP BY sport`,
      [athleteId, from, to],
    ).map((r) => [r.sport, r]),
  );

/** Training volume of the last 30 days against the average 30 days of the 90 before (daily_activity: no hidden, no duplicates). */
export function volumeHighlights(db: Db, athleteId: number, end: string): HealthHighlight[] {
  const recentFrom = shiftDay(end, -(VOLUME_RECENT_DAYS - 1));
  const base = volumeBetween(db, athleteId, shiftDay(recentFrom, -VOLUME_BASE_DAYS), shiftDay(recentFrom, -1));
  const recent = volumeBetween(db, athleteId, recentFrom, end);
  const sports = [...base.values()]
    .filter((r) => r.n >= VOLUME_MIN_BASE_ACTIVITIES && r.moving_s > 0)
    .sort((a, b) => b.moving_s - a.moving_s || a.sport.localeCompare(b.sport))
    .slice(0, VOLUME_MAX_SPORTS);
  const out: HealthHighlight[] = [];
  for (const b of sports) {
    const r = recent.get(b.sport);
    const measure = sportInfo(b.sport).distance && b.distance_m > 0 ? 'distance' : 'time';
    const value = (row: VolumeRow | undefined) => (!row ? 0 : measure === 'distance' ? row.distance_m : row.moving_s);
    const change = volumeChange(value(r), value(b));
    if (change === null || Math.abs(change) < VOLUME_MIN_CHANGE) continue;
    out.push({
      id: `volume:${b.sport}`,
      kind: 'volume',
      message: change > 0 ? 'volumeMore' : 'volumeLess',
      key: b.sport,
      metric: 'activities',
      tone: 'neutral',
      score: Math.abs(change) / VOLUME_MIN_CHANGE,
      day: end,
      values: {
        sport: b.sport,
        measure,
        recent: value(r),
        average: (value(b) * VOLUME_RECENT_DAYS) / VOLUME_BASE_DAYS,
        pct: change,
        days: VOLUME_RECENT_DAYS,
      },
    });
  }
  return out;
}

/** A health best as a highlight (also used by "What's new"). */
export function bestHighlight(b: HealthBest, previous?: number | null): HealthHighlight {
  return {
    id: `best:${b.key}`,
    kind: 'best',
    message: 'best',
    key: b.key,
    metric: b.metric,
    tone: b.key === 'weightMilestone' ? 'neutral' : 'good',
    score: BEST_SCORE,
    day: b.day,
    values: {
      value: b.value,
      fromDay: b.fromDay,
      previous: previous ?? null,
      target: b.target ?? null,
      startKg: b.startKg ?? null,
      startDay: b.startDay ?? null,
      changeKg: b.changeKg ?? null,
    },
  };
}

const SERIES_OF: Record<HealthBest['key'], keyof Omit<BestsInput, 'sleepGoalMin'>> = {
  restingHr7d: 'restingHr',
  hrv7d: 'hrv',
  vo2max: 'vo2max',
  stepStreak: 'steps',
  sleepStreak: 'sleep',
  weightMilestone: 'weight',
};

/** Bests set within the last BEST_RECENT_DAYS of their measure, with BEST_MIN_HISTORY_DAYS of it before. */
export function recentBests(input: BestsInput): HealthHighlight[] {
  return computeBests(input).flatMap((b) => {
    const s = input[SERIES_OF[b.key]];
    if (!s?.points.length) return [];
    const first = s.points[0]!.day;
    const recent = b.day >= shiftDay(s.end, -(BEST_RECENT_DAYS - 1));
    const history = first <= shiftDay(b.fromDay, -BEST_MIN_HISTORY_DAYS);
    return recent && history ? [bestHighlight(b)] : [];
  });
}

/** The highlights of the latest data; `bests: false` leaves the recent bests out ("What's new" judges bests itself). */
export function buildHighlights(db: Db, athleteId: number, opts: { bests?: boolean } = {}): HealthHighlightsResponse {
  const loaded = loadTrendSeries(db, athleteId);
  if (!loaded.asOf) return { asOf: null, highlights: [] };
  const items = [
    ...trendHighlights(loaded),
    ...volumeHighlights(db, athleteId, loaded.trainingEnd ?? loaded.asOf),
    ...(opts.bests === false ? [] : recentBests(loadBestsInput(db, athleteId, loaded.asOf))),
  ];
  return { asOf: loaded.asOf, highlights: rankHighlights(items) };
}
