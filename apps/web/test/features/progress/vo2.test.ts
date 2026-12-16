/** VO2max reference scale (apps/web/src/features/progress/vo2.ts). */
import { describe, expect, it } from 'vitest';
import { levelAtCut, vo2NormView, vo2ScalePosition } from '@/features/progress/vo2';

// men 30–39: fair from 36.7, good from 41.0, excellent from 44.4, superior from 48.9
const CUT = [36.7, 41.0, 44.4, 48.9];
const latest = (value: number) => ({ day: '2026-12-01', value });

describe('VO2max scale position', () => {
  it('draws each level a fifth wide and puts boundaries at the start of the higher level', () => {
    expect(vo2ScalePosition(36.7, CUT)).toBeCloseTo(0.2);
    expect(vo2ScalePosition(41.0, CUT)).toBeCloseTo(0.4);
    expect(vo2ScalePosition(44.4, CUT)).toBeCloseTo(0.6);
    expect(vo2ScalePosition(48.9, CUT)).toBeCloseTo(0.8);
    // halfway through good
    expect(vo2ScalePosition(42.7, CUT)).toBeCloseTo(0.5);
    expect(vo2ScalePosition(36.69, CUT)).toBeLessThan(0.2);
  });

  it('gives the open ends the width of their neighbour and stops at the ends', () => {
    // poor spans 36.7 − 4.3 = 32.4 … 36.7, superior 48.9 … 48.9 + 4.5 = 53.4
    expect(vo2ScalePosition(32.4, CUT)).toBeCloseTo(0);
    expect(vo2ScalePosition(34.55, CUT)).toBeCloseTo(0.1);
    expect(vo2ScalePosition(51.15, CUT)).toBeCloseTo(0.9);
    expect(vo2ScalePosition(20, CUT)).toBe(0);
    expect(vo2ScalePosition(70, CUT)).toBe(1);
  });
});

describe('VO2max norm view', () => {
  it('marks the athlete’s age band and latest reading', () => {
    const v = vo2NormView({ age: 38, latest: latest(46) }, 'male');
    expect(v.rows).toHaveLength(6);
    expect(v.rows.filter((r) => r.own).map((r) => r.norm.minAge)).toEqual([30]);
    expect(v.own?.cut).toEqual(CUT);
    expect(v.marker).toMatchObject({ value: 46, day: '2026-12-01', level: 'excellent' });
    expect(v.marker!.pos).toBeGreaterThan(0.6);
    expect(v.marker!.pos).toBeLessThan(0.8);
  });

  it('agrees with the level on a boundary', () => {
    expect(vo2NormView({ age: 38, latest: latest(48.9) }, 'male').marker?.level).toBe('superior');
    expect(vo2NormView({ age: 38, latest: latest(48.89) }, 'male').marker?.level).toBe('excellent');
    // 30 is the first year of the next band
    expect(vo2NormView({ age: 30, latest: latest(40) }, 'male').own?.minAge).toBe(30);
    expect(vo2NormView({ age: 29, latest: latest(40) }, 'male').own?.minAge).toBe(20);
  });

  it('shows the table without marks when the age is missing', () => {
    const v = vo2NormView({ age: null, latest: latest(46) }, 'female');
    expect(v.rows).toHaveLength(6);
    expect(v.rows.some((r) => r.own)).toBe(false);
    expect(v.own).toBeNull();
    expect(v.marker).toBeNull();
  });

  it('keeps the age band but has no marker without a reading', () => {
    const v = vo2NormView({ age: 52, latest: null }, 'other');
    expect(v.own?.minAge).toBe(50);
    expect(v.marker).toBeNull();
  });

  it('classifies by the table shown', () => {
    // 42 is good for men of 38 but superior for women of the same age
    expect(vo2NormView({ age: 38, latest: latest(42) }, 'male').marker?.level).toBe('good');
    expect(vo2NormView({ age: 38, latest: latest(42) }, 'female').marker?.level).toBe('superior');
  });

  it('names the level each column starts', () => {
    expect([0, 1, 2, 3].map(levelAtCut)).toEqual(['fair', 'good', 'excellent', 'superior']);
  });
});
