/**
 * Sleep score and sleep debt on the web: band styles (status color + icon + label, never color alone), the score
 * trend, the bedtime shift and the numbers of the debt chart. Pure helpers (tests:
 * test/features/health/sleep-score.test.ts); the model itself is the server's (features/health/sleep-score.ts).
 */
import { AlertTriangle, CheckCircle2, MinusCircle, Sparkles, type LucideIcon } from 'lucide-react';
import {
  SLEEP_SCORE_BANDS,
  dayNumber,
  mean,
  type SleepDebt,
  type SleepNight,
  type SleepScore,
  type SleepScoreBand,
} from '@cadence/shared';
import type { BadgeTone } from './readiness';

/** Status styling per band; `color` is a CSS color for rings and bars. */
export const SCORE_BAND_STYLE: Record<SleepScoreBand, { tone: BadgeTone; icon: LucideIcon; color: string }> = {
  excellent: { tone: 'good', icon: Sparkles, color: 'var(--good)' },
  good: { tone: 'good', icon: CheckCircle2, color: 'var(--good)' },
  fair: { tone: 'warning', icon: MinusCircle, color: 'var(--warning)' },
  poor: { tone: 'critical', icon: AlertTriangle, color: 'var(--critical)' },
};

/** Band of a 0–100 value (a score, or a part's points as a share of its maximum × 100). */
export function scoreBand(value: number): SleepScoreBand {
  for (const b of SLEEP_SCORE_BANDS) if (value >= b.min) return b.key;
  return 'poor';
}

/** Parts of a score in display order: the bedtime part only when it was judged. */
export function scoreParts(s: SleepScore): { key: 'duration' | 'bedtime' | 'interruptions'; points: number; max: number }[] {
  return [
    { key: 'duration' as const, points: s.duration.points, max: s.duration.max },
    ...(s.bedtime ? [{ key: 'bedtime' as const, points: s.bedtime.points, max: s.bedtime.max }] : []),
    { key: 'interruptions' as const, points: s.interruptions.points, max: s.interruptions.max },
  ];
}

/** Signed shift of the bedtime against the usual one in minutes (+ later, − earlier), across midnight. */
export function bedtimeShift(bedtimeMin: number, usualMin: number): number {
  const d = (((bedtimeMin - usualMin) % 1440) + 1440) % 1440;
  return d > 720 ? d - 1440 : d;
}

export interface ScoreTrendPoint {
  night: SleepNight;
  score: number;
  /** Mean score of the scored nights of the 7 days up to this one (null below 3 of them). */
  avg7: number | null;
}

/** Scored main nights, oldest first, with the 7-night average of the score. */
export function scoreTrend(nights: readonly SleepNight[]): ScoreTrendPoint[] {
  const scored = nights
    .filter((n) => n.kind === 'night' && n.score !== null)
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return scored.map((n, i) => {
    const dn = dayNumber(n.day);
    const window: number[] = [];
    for (let k = i; k >= 0 && dayNumber(scored[k]!.day) > dn - 7; k--) window.push(scored[k]!.score!.score);
    return { night: n, score: n.score!.score, avg7: window.length >= 3 ? mean(window) : null };
  });
}

/** Mean score of the scored nights; null without any. */
export const meanScore = (nights: readonly SleepNight[]): number | null =>
  mean(nights.flatMap((n) => (n.kind === 'night' && n.score ? [n.score.score] : [])));

export interface DebtBar {
  day: string;
  asleepS: number | null;
  /** Surplus (> 0) and deficit (< 0) against the goal in hours: one of them is null. */
  aboveH: number | null;
  belowH: number | null;
  /** The debt after the night as a negative number of hours (the line runs below the zero line). */
  debtLineH: number;
  debtS: number;
  balanceS: number | null;
}

/** One bar per day of the debt window. */
export function debtBars(debt: SleepDebt): DebtBar[] {
  return debt.nights.map((n) => {
    const h = n.balanceS === null ? null : n.balanceS / 3600;
    return {
      day: n.day,
      asleepS: n.asleepS,
      aboveH: h !== null && h > 0 ? h : null,
      belowH: h !== null && h < 0 ? h : null,
      debtLineH: n.debtS === 0 ? 0 : -n.debtS / 3600,
      debtS: n.debtS,
      balanceS: n.balanceS,
    };
  });
}
