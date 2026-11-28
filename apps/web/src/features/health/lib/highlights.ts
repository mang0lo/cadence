/**
 * Wording of the health highlights, trends and bests (pure: the formatters come in, so tests need no React). The
 * server sends message keys and canonical values; everything the user reads is built here with t().
 */
import type { HealthBest, HealthHighlight, HealthTrend } from '@cadence/shared';
import type { TFunction } from '@/lib/i18n';

/** Catalogue identifier of the sleep measure ('sleep' = minutes asleep): formatted as a duration. */
export const SLEEP_ID = 'HKCategoryTypeIdentifierSleepAnalysis';

/** What the wording needs from useFormat() / useMetricFormat(). */
export interface HighlightFormat {
  t: TFunction;
  /** A value of a daily_metrics key with its unit ("51 bpm", "7 h 30 min"). */
  value: (metric: string, v: number) => string;
  /** The size of a difference with its unit, no sign ("4.6 bpm"). */
  diff: (metric: string, d: number) => string;
  /** A speed as running pace ("5:12 /km"). */
  pace: (mps: number) => string;
  /** The pace difference between two speeds, no sign ("0:12 /km"). */
  paceDiff: (fromMps: number, toMps: number) => string;
  distance: (m: number) => string;
  duration: (s: number) => string;
  pct: (fraction: number) => string;
  day: (day: string) => string;
  /** A range of days ("9 May – 11 May 2025", "24 Jul 2025 – 12 May 2026"): fmt.dayRange. */
  range: (from: string, to: string) => string;
  weight: (kg: number) => string;
  sport: (sport: string) => string;
}

const RUNS = 'runs';
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** The catalogue identifier a measure is formatted with. */
export const formatId = (metric: string): string => (metric === 'sleep' ? SLEEP_ID : metric);

/** A measure's value with its unit: pace for runs, the catalogue's format otherwise. */
export function measureValue(f: HighlightFormat, metric: string, v: number): string {
  return metric === RUNS ? f.pace(v) : f.value(formatId(metric), v);
}

/** Name of a trend measure. */
export const measureName = (t: TFunction, key: string): string => t(`health.trends.measures.${key}`);

/**
 * The change of a trend as the card shows it: in display units, signed, and whether a higher display value is better.
 * Runs show pace, where lower is faster: `value` is then the pace difference in seconds.
 */
export function trendChange(
  trend: Pick<HealthTrend, 'metric' | 'recent' | 'baseline' | 'better'>,
  paceSeconds: (mps: number) => number,
): { value: number; good: 'up' | 'down' } | null {
  if (trend.recent === null || trend.baseline === null) return null;
  if (trend.metric === RUNS) {
    if (trend.recent <= 0 || trend.baseline <= 0) return null;
    return { value: Math.round(paceSeconds(trend.recent) - paceSeconds(trend.baseline)), good: 'down' };
  }
  return { value: trend.recent - trend.baseline, good: trend.better };
}

/** i18n key of a trend's direction: runs (speeds) get faster or slower, the other measures rise or fall. */
export function directionKey(trend: Pick<HealthTrend, 'metric' | 'direction'>): string {
  if (trend.direction === null) return 'health.trends.direction.none';
  if (trend.metric === RUNS && trend.direction !== 'stable')
    return trend.direction === 'up' ? 'health.trends.faster' : 'health.trends.slower';
  return `health.trends.direction.${trend.direction}`;
}

/** The best's value as text: a 7-day mean or VO₂max with its unit, days in a row, or the milestone. */
export function bestValue(f: HighlightFormat, b: Pick<HealthBest, 'key' | 'metric' | 'value'>): string {
  if (b.key === 'stepStreak') return f.t('health.bests.stepDays', { count: b.value });
  if (b.key === 'sleepStreak') return f.t('health.bests.sleepNights', { count: b.value });
  if (b.key === 'weightMilestone')
    return f.t(b.value < 0 ? 'health.bests.weightBelow' : 'health.bests.weightAbove', { pct: f.pct(Math.abs(b.value)) });
  return f.value(formatId(b.metric), b.value);
}

/** The line under a best: when it was set and what it means. */
export function bestDetail(f: HighlightFormat, b: HealthBest): string {
  if (b.key === 'stepStreak' || b.key === 'sleepStreak') {
    const target =
      b.key === 'stepStreak'
        ? f.t('health.bests.stepTarget', { target: b.target ?? 0 })
        : f.t('health.bests.sleepTarget', { target: f.value(SLEEP_ID, b.target ?? 0) });
    return `${f.range(b.fromDay, b.day)} · ${target}`;
  }
  if (b.key === 'weightMilestone' && b.startKg !== undefined && b.changeKg !== undefined && b.startDay)
    return `${f.day(b.day)} · ${f.t('health.bests.weightDetail', {
      change: `${b.changeKg < 0 ? '−' : '+'}${f.weight(Math.abs(b.changeKg))}`,
      start: f.weight(b.startKg),
      date: f.day(b.startDay),
    })}`;
  if (b.key === 'restingHr7d' || b.key === 'hrv7d') return f.t('health.bests.week', { date: f.day(b.day) });
  return f.t('health.bests.on', { date: f.day(b.day) });
}

/**
 * i18n key of the badge next to a highlight: "New best", but "New milestone" for weight, which is neutral (whether a
 * milestone below or above the start weight is good is the athlete's call); null for the other kinds.
 */
export function badgeKey(h: Pick<HealthHighlight, 'kind' | 'key'>): string | null {
  if (h.kind !== 'best') return null;
  return h.key === 'weightMilestone' ? 'health.highlights.newMilestone' : 'health.highlights.newBest';
}

/** A best of a highlight's values (What's new and the widget carry the best's fields in `values`). */
export function bestOfHighlight(h: HealthHighlight): HealthBest | null {
  const value = num(h.values.value);
  const fromDay = str(h.values.fromDay);
  if (value === null || !fromDay) return null;
  return {
    key: h.key as HealthBest['key'],
    metric: h.metric,
    value,
    fromDay,
    day: h.day,
    ...(num(h.values.target) !== null ? { target: num(h.values.target)! } : {}),
    ...(num(h.values.startKg) !== null ? { startKg: num(h.values.startKg)! } : {}),
    ...(str(h.values.startDay) ? { startDay: str(h.values.startDay)! } : {}),
    ...(num(h.values.changeKg) !== null ? { changeKg: num(h.values.changeKg)! } : {}),
  };
}

/**
 * Subtitle of the Highlights widget. The findings end on the latest day with data ("in the last 30 days", "for 3
 * weeks"): when that is not today, the subtitle names it, like the readiness widget does.
 */
export function highlightsSubtitle(t: TFunction, day: (d: string) => string, asOf: string | null | undefined, today: string): string {
  return asOf && asOf !== today ? t('health.common.asOf', { date: day(asOf) }) : t('health.highlights.subtitle');
}

const VOLUME_VERBS = new Set(['run', 'ride', 'walk', 'hike', 'swim']);

/** The sentence of a highlight and a quieter detail line (or null). */
export function highlightText(f: HighlightFormat, h: HealthHighlight): { text: string; detail: string | null } {
  const { t } = f;
  const v = h.values;
  if (h.kind === 'deviation') {
    const diff = num(v.diff) ?? 0;
    const usual = num(v.usual);
    return {
      text: t(`health.highlights.messages.${h.message}`, {
        measure: measureName(t, h.key),
        diff: f.diff(formatId(h.metric), Math.abs(diff)),
        count: num(v.weeks) ?? 0,
      }),
      detail: usual !== null ? t('health.highlights.usual', { value: measureValue(f, h.metric, usual) }) : null,
    };
  }
  if (h.kind === 'trend') {
    const recent = num(v.recent);
    const baseline = num(v.baseline);
    const runs = h.metric === RUNS;
    const diff =
      runs && recent !== null && baseline !== null
        ? f.paceDiff(baseline, recent)
        : f.diff(formatId(h.metric), Math.abs(num(v.diff) ?? 0));
    const message = runs ? (h.message === 'trendUp' ? 'paceFaster' : 'paceSlower') : h.message;
    const lo = num(v.hrLo);
    const hi = num(v.hrHi);
    return {
      text: t(`health.highlights.messages.${message}`, { measure: measureName(t, h.key), diff }),
      detail:
        lo !== null && hi !== null
          ? t('health.trends.hrBand', { lo, hi })
          : recent !== null && baseline !== null
            ? `${measureValue(f, h.metric, recent)} · ${t('health.highlights.usual', { value: measureValue(f, h.metric, baseline) })}`
            : null,
    };
  }
  if (h.kind === 'volume') {
    const sport = str(v.sport) ?? h.key;
    const distance = str(v.measure) === 'distance';
    const pct = f.pct(Math.abs(num(v.pct) ?? 0));
    const days = num(v.days) ?? 30;
    const more = h.message === 'volumeMore';
    const text = VOLUME_VERBS.has(sport)
      ? t(`health.highlights.volume.${sport}.${more ? 'more' : 'less'}`, { pct, days })
      : t(`health.highlights.messages.${h.message}`, {
          sport: f.sport(sport),
          pct,
          days,
          measure: t(distance ? 'health.highlights.measureDistance' : 'health.highlights.measureTime'),
        });
    const amount = (x: number) => (distance ? f.distance(x) : f.duration(x));
    const recent = num(v.recent);
    const average = num(v.average);
    return {
      text,
      detail: recent !== null && average !== null ? t('health.highlights.volumeDetail', { recent: amount(recent), average: amount(average) }) : null,
    };
  }
  // a best
  const b = bestOfHighlight(h);
  const previous = num(v.previous);
  return {
    text: t('health.highlights.messages.best', {
      title: t(`health.bests.names.${h.key}`),
      value: b ? bestValue(f, b) : '–',
    }),
    detail: b
      ? [bestDetail(f, b), previous !== null ? t('health.highlights.previous', { value: bestValue(f, { ...b, value: previous }) }) : null]
          .filter(Boolean)
          .join(' · ')
      : null,
  };
}
