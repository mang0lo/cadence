/** VO2max norms and fitness levels (src/features/progress.ts). */
import { describe, expect, it } from 'vitest';
import { PROGRESS_VO2_NORMS, vo2Bands, vo2Level, vo2Levels, vo2NormFor, vo2NormTable } from '../src/features/progress';

describe('VO2max norms', () => {
  it('cover every age without gaps, with rising boundaries and lower values for women', () => {
    for (const sex of ['male', 'female'] as const) {
      const table = PROGRESS_VO2_NORMS[sex];
      expect(table[0]!.minAge).toBe(20);
      expect(table.at(-1)!.maxAge).toBeNull();
      table.forEach((r, k) => {
        if (k > 0) expect(r.minAge).toBe(table[k - 1]!.maxAge! + 1);
        expect([...r.cut]).toEqual([...r.cut].sort((a, b) => a - b));
        // fitness falls with age
        if (k > 0) r.cut.forEach((c, i) => expect(c).toBeLessThan(table[k - 1]!.cut[i]!));
      });
    }
    PROGRESS_VO2_NORMS.female.forEach((r, k) =>
      r.cut.forEach((c, i) => expect(c).toBeLessThan(PROGRESS_VO2_NORMS.male[k]!.cut[i]!)),
    );
  });

  it('picks the age band, with the band edges inclusive', () => {
    expect(vo2NormFor(29, 'male')!.minAge).toBe(20);
    expect(vo2NormFor(30, 'male')!.minAge).toBe(30);
    expect(vo2NormFor(69, 'female')!.minAge).toBe(60);
    expect(vo2NormFor(70, 'female')!.minAge).toBe(70);
    expect(vo2NormFor(104, 'male')!.minAge).toBe(70);
    // the norms start at 20: younger athletes count as 20–29
    expect(vo2NormFor(16, 'male')!.minAge).toBe(20);
    expect(vo2NormFor(0, 'female')!.minAge).toBe(20);
  });

  it('bands depend on age and sex', () => {
    const m38 = vo2Levels(38, 'male')!;
    expect(m38.map((l) => l.key)).toEqual(['poor', 'fair', 'good', 'excellent', 'superior']);
    expect(m38[0]).toEqual({ key: 'poor', min: null, max: 36.7 });
    expect(m38[4]).toEqual({ key: 'superior', min: 48.9, max: null });
    // each band ends where the next one starts
    m38.slice(1).forEach((l, i) => expect(l.min).toBe(m38[i]!.max));
    expect(vo2Level(50.8, m38)).toBe('superior');
    expect(vo2Level(42, m38)).toBe('good');
    expect(vo2Level(30, m38)).toBe('poor');
    const f38 = vo2Levels(38, 'female')!;
    expect(vo2Level(42, f38)).toBe('superior');
    expect(vo2Levels(75, 'male')![1]!.min).toBe(24.9);
    expect(vo2Bands(vo2NormFor(75, 'male')!)).toEqual(vo2Levels(75, 'male'));
  });

  it('puts a value on a boundary into the higher level', () => {
    const m38 = vo2Levels(38, 'male')!; // 36.7 / 41.0 / 44.4 / 48.9
    expect(vo2Level(36.69, m38)).toBe('poor');
    expect(vo2Level(36.7, m38)).toBe('fair');
    expect(vo2Level(40.99, m38)).toBe('fair');
    expect(vo2Level(41.0, m38)).toBe('good');
    expect(vo2Level(44.4, m38)).toBe('excellent');
    expect(vo2Level(48.89, m38)).toBe('excellent');
    expect(vo2Level(48.9, m38)).toBe('superior');
    expect(vo2Level(0, m38)).toBe('poor');
    expect(vo2Level(95, m38)).toBe('superior');
  });

  it('a profile without an age has no levels', () => {
    expect(vo2NormFor(null, 'male')).toBeNull();
    expect(vo2NormFor(Number.NaN, 'female')).toBeNull();
    expect(vo2Levels(null, 'male')).toBeNull();
    expect(vo2Levels(null, null)).toBeNull();
  });

  it('a profile without a sex uses the mean of both tables', () => {
    const m38 = vo2Levels(38, 'male')!;
    const f38 = vo2Levels(38, 'female')!;
    const other = vo2Levels(38, null)!;
    expect(other[1]!.min!).toBeGreaterThan(f38[1]!.min!);
    expect(other[1]!.min!).toBeLessThan(m38[1]!.min!);
    expect(other[1]!.min).toBe(33.6); // (36.7 + 30.5) / 2
    expect(vo2Levels(38, 'other')).toEqual(other);
    expect(vo2Levels(38, 'unknown')).toEqual(other);
    expect(vo2NormTable(null)).toHaveLength(PROGRESS_VO2_NORMS.male.length);
    expect(vo2NormTable(null)[0]!.cut[0]).toBe(35.2); // (38.1 + 32.3) / 2
    expect(vo2NormTable('male')).toBe(PROGRESS_VO2_NORMS.male);
  });
});
