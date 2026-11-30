/**
 * Week and month in review (apps/web/src/features/consistency/lib.ts): when the dashboard shows the "last week" /
 * "last month" card, which period it stands for, the names of periods and the days the page lists.
 */
import { describe, expect, it } from 'vitest';
import type { PeriodDay, PeriodReview } from '@cadence/shared';
import {
  justEndedKey,
  reviewCardsFor,
  reviewElevation,
  reviewName,
  reviewPath,
  shownReviewDays,
  switchedReviewKey,
} from '@/features/consistency/lib';
import { messages } from '@/features/consistency/messages';
import { createFormatter } from '@/lib/format';
import { createT } from '@/lib/i18n';
import { commonMessages } from '@/lib/messages';

const day = (d: string, n = 0): PeriodDay => ({ day: d, workouts: Array.from({ length: n }, () => ({}) as PeriodDay['workouts'][number]) });

describe('review cards on the dashboard', () => {
  it('show last week on the first day of the athlete week and last month on the 1st', () => {
    // Mon 23 Nov 2026, Sun 22 Nov, Tue 1 Dec, Sun 1 Nov
    expect(reviewCardsFor('2026-11-23', 1)).toEqual(['week']);
    expect(reviewCardsFor('2026-11-23', 0)).toEqual([]);
    expect(reviewCardsFor('2026-11-22', 0)).toEqual(['week']);
    expect(reviewCardsFor('2026-11-24', 1)).toEqual([]);
    expect(reviewCardsFor('2026-12-01', 1)).toEqual(['month']);
    expect(reviewCardsFor('2026-11-01', 0)).toEqual(['week', 'month']);
  });

  it('stand for the period that ended yesterday', () => {
    expect(justEndedKey('week', '2026-11-23', 1)).toBe('2026-W47');
    expect(justEndedKey('week', '2026-11-22', 0)).toBe('2026-W46');
    expect(justEndedKey('month', '2026-12-01', 1)).toBe('2026-11');
    expect(justEndedKey('month', '2027-01-01', 1)).toBe('2026-12');
    expect(justEndedKey('week', '2026-01-05', 1)).toBe('2026-W01');
  });
});

describe('review pages', () => {
  it('have a path per period and key', () => {
    expect(reviewPath('week')).toBe('/review/week');
    expect(reviewPath('month', '2026-11')).toBe('/review/month/2026-11');
    expect(reviewPath('week', '2026-W47')).toBe('/review/week/2026-W47');
  });

  it('name weeks by number and months by name', () => {
    const t = createT('de', 'de-DE', { common: commonMessages, consistency: messages });
    const fmt = createFormatter('metric', 'de-DE', 'de');
    expect(reviewName(t, fmt, { period: 'week', key: '2026-W07', start: '2026-02-09' })).toBe('Woche 7');
    expect(reviewName(t, fmt, { period: 'month', key: '2026-11', start: '2026-11-01' })).toBe('November 2026');
    const en = createT('en', 'en-US', { common: commonMessages, consistency: messages });
    expect(reviewName(en, fmt, { period: 'week', key: '2026-W47', start: '2026-11-16' })).toBe('Week 47');
  });

  it('name the average after the periods it covers (fewer while the data is young)', () => {
    const de = createT('de', 'de-DE', { common: commonMessages, consistency: messages });
    const en = createT('en', 'en-US', { common: commonMessages, consistency: messages });
    expect(en('consistency.review.average.week', { value: '4.3', count: 4 })).toBe('Ø 4 weeks: 4.3');
    expect(en('consistency.review.average.week', { value: '3', count: 1 })).toBe('Ø 1 week: 3');
    expect(en('consistency.review.colAvg.month', { count: 3 })).toBe('Ø 3 months');
    expect(de('consistency.review.average.month', { value: '16,3', count: 2 })).toBe('Ø 2 Monate: 16,3');
    expect(de('consistency.review.colAvg.week', { count: 2 })).toBe('Ø 2 Wochen');
    expect(de('consistency.review.colAvg.month', { count: 1 })).toBe('Ø 1 Monat');
  });

  it('list every day of a week but only the active days of a month', () => {
    const week = { period: 'week', days: [day('2026-11-16', 1), day('2026-11-17'), day('2026-11-18', 2)] } as PeriodReview;
    expect(shownReviewDays(week).map((d) => d.day)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18']);
    const month = { ...week, period: 'month' } as PeriodReview;
    expect(shownReviewDays(month).map((d) => d.day)).toEqual(['2026-11-16', '2026-11-18']);
  });

  it('show the descent of a ski day in its day list, the gain of other activities', () => {
    const fmt = createFormatter('metric', 'de-DE', 'de');
    const ski = { sport: 'alpine_ski', elevationGainM: 12, elevationLossM: 2190 };
    expect(reviewElevation(fmt, ski)).toBe('↘ 2.190 m');
    expect(reviewElevation(fmt, { ...ski, sport: 'snowboard', elevationLossM: null })).toBeNull();
    expect(reviewElevation(fmt, { ...ski, sport: 'nordic_ski' })).toBe('↗ 12 m');
    expect(reviewElevation(fmt, { sport: 'run', elevationGainM: 0, elevationLossM: 80 })).toBeNull();
  });

  it('keep the context when switching between week and month', () => {
    const week = { period: 'week', start: '2026-06-29', end: '2026-07-05', asOf: '2026-11-23', weekStart: 1 } as const;
    // the week of 29 Jun – 5 Jul has its Thursday in July
    expect(switchedReviewKey(week, 'month')).toBe('2026-07');
    const month = { period: 'month', start: '2026-10-01', end: '2026-10-31', asOf: '2026-11-23', weekStart: 1 } as const;
    expect(switchedReviewKey(month, 'week')).toBe('2026-W44');
    // a running month: the week of the last day with data
    expect(switchedReviewKey({ ...month, start: '2026-11-01', end: '2026-11-30' }, 'week')).toBe('2026-W48');
    // a running week across the turn of a month whose data ends before the new month
    expect(switchedReviewKey({ ...week, start: '2026-11-30', end: '2026-12-06', asOf: '2026-11-30' }, 'month')).toBe('2026-11');
  });
});
