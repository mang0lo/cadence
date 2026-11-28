/**
 * Keys of the week and month reviews (consistency contract): ISO-like week keys for either week start, month keys,
 * their ranges and the step to the previous / next period.
 */
import { describe, expect, it } from 'vitest';
import { reviewKeyOf, reviewRange, shiftReviewKey } from '../src';

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

describe('review keys', () => {
  it('number Monday weeks like ISO 8601', () => {
    // 1 Jan 2026 is a Thursday: week 1 of 2026 starts on Mon 29 Dec 2025
    expect(reviewKeyOf('week', '2025-12-29', 1)).toBe('2026-W01');
    expect(reviewKeyOf('week', '2026-01-04', 1)).toBe('2026-W01');
    expect(reviewKeyOf('week', '2025-12-28', 1)).toBe('2025-W52');
    expect(reviewRange('week', '2026-W01', 1)).toEqual({ start: '2025-12-29', end: '2026-01-04' });
    // 2020 had 53 ISO weeks (1 Jan 2020 was a Wednesday … 31 Dec 2020 a Thursday)
    expect(reviewKeyOf('week', '2020-12-31', 1)).toBe('2020-W53');
    expect(reviewKeyOf('week', '2021-01-03', 1)).toBe('2020-W53');
    expect(reviewRange('week', '2020-W53', 1)).toEqual({ start: '2020-12-28', end: '2021-01-03' });
    expect(reviewKeyOf('week', '2026-11-23', 1)).toBe('2026-W48');
    expect(reviewRange('week', '2026-W48', 1)).toEqual({ start: '2026-11-23', end: '2026-11-29' });
  });

  it('give Sunday weeks to the year of their Wednesday', () => {
    // Sun 28 Dec 2025 – Sat 3 Jan 2026: its Wednesday is 31 Dec, so it is the last week of 2025
    expect(reviewKeyOf('week', '2026-01-01', 0)).toBe('2025-W53');
    expect(reviewRange('week', '2025-W53', 0)).toEqual({ start: '2025-12-28', end: '2026-01-03' });
    expect(reviewRange('week', '2026-W01', 0)).toEqual({ start: '2026-01-04', end: '2026-01-10' });
    // the Sunday week of 22 Nov 2026 has its Wednesday in the 47th seven days of the year (ISO: week 48 from Monday)
    expect(reviewKeyOf('week', '2026-11-22', 0)).toBe('2026-W47');
    expect(reviewRange('week', '2026-W47', 0)).toEqual({ start: '2026-11-22', end: '2026-11-28' });
  });

  it('round-trip every day of several years for both week starts', () => {
    for (const weekStart of [0, 1] as const) {
      let day = '2019-12-20';
      let last = '';
      while (day < '2028-01-10') {
        const key = reviewKeyOf('week', day, weekStart);
        const r = reviewRange('week', key, weekStart)!;
        expect(r, `${day} ${weekStart}`).not.toBeNull();
        expect(day >= r.start && day <= r.end, `${day} in ${key}`).toBe(true);
        expect(new Date(`${r.start}T00:00:00Z`).getUTCDay()).toBe(weekStart);
        expect(reviewKeyOf('week', r.start, weekStart)).toBe(key);
        expect(reviewKeyOf('week', r.end, weekStart)).toBe(key);
        // consecutive weeks have consecutive keys (week 1 follows week 52 or 53)
        if (key !== last) {
          if (last) expect(shiftReviewKey('week', last, weekStart, 1)).toBe(key);
          last = key;
        }
        day = addDays(day, 1);
      }
    }
  });

  it('cover a month from its first to its last day', () => {
    expect(reviewKeyOf('month', '2026-02-14', 1)).toBe('2026-02');
    expect(reviewRange('month', '2026-02', 1)).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(reviewRange('month', '2024-02', 0)).toEqual({ start: '2024-02-01', end: '2024-02-29' });
    expect(reviewRange('month', '2026-12', 1)).toEqual({ start: '2026-12-01', end: '2026-12-31' });
  });

  it('step to the previous and next period', () => {
    expect(shiftReviewKey('month', '2026-01', 1, -1)).toBe('2025-12');
    expect(shiftReviewKey('month', '2026-12', 1, 1)).toBe('2027-01');
    expect(shiftReviewKey('month', '2026-11', 1, -3)).toBe('2026-08');
    expect(shiftReviewKey('week', '2026-W01', 1, -1)).toBe('2025-W52');
    expect(shiftReviewKey('week', '2020-W53', 1, 1)).toBe('2021-W01');
    expect(shiftReviewKey('week', '2026-W48', 1, -4)).toBe('2026-W44');
    expect(shiftReviewKey('week', '2026-W60', 1, 1)).toBeNull();
  });

  it('reject keys that name no period', () => {
    for (const [period, key] of [
      ['week', '2026-W00'],
      ['week', '2026-W54'],
      // 2025 has 52 ISO weeks (but 53 Sunday weeks, see below)
      ['week', '2025-W53'],
      ['week', '2026-W5'],
      ['week', '2026-11'],
      ['week', '1969-W10'],
      ['month', '2026-13'],
      ['month', '2026-00'],
      ['month', '2026-W48'],
      ['month', '2201-01'],
      ['month', ''],
    ] as const)
      expect(reviewRange(period, key, 1), `${period} ${key}`).toBeNull();
    expect(reviewRange('week', '2025-W53', 0)).not.toBeNull();
  });
});
