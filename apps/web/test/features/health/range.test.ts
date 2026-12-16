import { describe, expect, it } from 'vitest';
import {
  autoAgg,
  checkCustomRange,
  decodeRange,
  encodeRange,
  lastAllowedDay,
  rangePatch,
  rangeState,
  readRangeParams,
  seedCustom,
  selectionDays,
  type RangeSelection,
} from '@/features/health/lib/range';
import { patchParams } from '@/lib/urlParams';

const TODAY = '2026-12-16';
const DATA = { firstDay: '2024-11-24', lastDay: '2026-12-14' };
const url = (query: string) => readRangeParams(new URLSearchParams(query));
const custom = (fromDay: string, toDay: string): RangeSelection => ({ key: 'custom', fromDay, toDay });

describe('health range: the URL', () => {
  it('reads presets and custom ranges, and nothing else', () => {
    expect(url('')).toBeNull();
    expect(url('range=90d')).toEqual({ key: '90d' });
    expect(url('range=all&from=2026-01-01')).toEqual({ key: 'all' });
    expect(url('range=3m')).toBeNull();
    expect(url('range=toString')).toBeNull();
    // a custom range keeps its raw days (also broken ones), so the picker can show what is wrong with them
    expect(url('range=custom&from=2026-01-01&to=2026-03-31&day=2026-02-02')).toEqual(custom('2026-01-01', '2026-03-31'));
    expect(url('range=custom&from=2026-02-30')).toEqual(custom('2026-02-30', ''));
  });

  it('writes a range so that it reads back the same, and a preset drops the custom days', () => {
    const start = new URLSearchParams('day=2026-02-02&range=custom&from=2026-01-01&to=2026-01-31');
    const toPreset = patchParams(start, rangePatch({ key: '6m' }));
    expect(toPreset.toString()).toBe('day=2026-02-02&range=6m');
    const toCustom = patchParams(toPreset, rangePatch(custom('2025-05-01', '2025-08-31')));
    expect(toCustom.get('day')).toBe('2026-02-02');
    expect(readRangeParams(toCustom)).toEqual(custom('2025-05-01', '2025-08-31'));
  });
});

describe('health range: checking a custom range', () => {
  it('needs two calendar days', () => {
    expect(checkCustomRange({ fromDay: '', toDay: '2026-03-01' }, TODAY, DATA)).toBe('missing');
    expect(checkCustomRange({ fromDay: '2026-01-01', toDay: '' }, TODAY, DATA)).toBe('missing');
    expect(checkCustomRange({ fromDay: '2026-02-30', toDay: '2026-03-01' }, TODAY, DATA)).toBe('missing');
    expect(checkCustomRange({ fromDay: '2026-1-5', toDay: '2026-03-01' }, TODAY, DATA)).toBe('missing');
  });

  it('refuses a start after the end, but takes a single day', () => {
    expect(checkCustomRange({ fromDay: '2026-03-02', toDay: '2026-03-01' }, TODAY, DATA)).toBe('order');
    expect(checkCustomRange({ fromDay: '2026-03-01', toDay: '2026-03-01' }, TODAY, DATA)).toBeNull();
  });

  it('refuses days in the future, unless the data already reaches them', () => {
    expect(checkCustomRange({ fromDay: '2026-12-01', toDay: '2026-12-17' }, TODAY, DATA)).toBe('future');
    expect(checkCustomRange({ fromDay: '2027-01-01', toDay: '2027-01-31' }, TODAY, DATA)).toBe('future');
    expect(checkCustomRange({ fromDay: '2026-12-01', toDay: TODAY }, TODAY, DATA)).toBeNull();
    // records of a zone ahead of the browser's: their latest day may be "tomorrow" here
    const ahead = { firstDay: DATA.firstDay, lastDay: '2026-12-17' };
    expect(lastAllowedDay(TODAY, ahead)).toBe('2026-12-17');
    expect(checkCustomRange({ fromDay: '2026-12-01', toDay: '2026-12-17' }, TODAY, ahead)).toBeNull();
    expect(lastAllowedDay(TODAY, null)).toBe(TODAY);
  });

  it('refuses a range without any day of data, once the data is known', () => {
    expect(checkCustomRange({ fromDay: '2023-01-01', toDay: '2024-11-23' }, TODAY, DATA)).toBe('noData');
    expect(checkCustomRange({ fromDay: '2026-12-15', toDay: TODAY }, TODAY, DATA)).toBe('noData');
    expect(checkCustomRange({ fromDay: '2023-01-01', toDay: '2024-11-24' }, TODAY, DATA)).toBeNull();
    expect(checkCustomRange({ fromDay: '2023-01-01', toDay: '2024-11-23' }, TODAY, null)).toBeNull();
  });
});

describe('health range: the days shown', () => {
  it('anchors presets to the latest data day', () => {
    expect(selectionDays({ key: '90d' }, DATA.lastDay, DATA.firstDay, TODAY)).toEqual({ fromDay: '2026-09-16', toDay: '2026-12-14', days: 90 });
    expect(selectionDays({ key: 'all' }, null, null, TODAY)).toEqual({ fromDay: undefined, toDay: TODAY, days: null });
  });

  it('keeps the days of a custom range, starting no earlier than the data', () => {
    expect(selectionDays(custom('2025-02-01', '2025-04-30'), DATA.lastDay, DATA.firstDay, TODAY)).toEqual({
      fromDay: '2025-02-01',
      toDay: '2025-04-30',
      days: 89,
    });
    // the end is the one asked for, also after the latest data day
    expect(selectionDays(custom('2026-12-01', TODAY), DATA.lastDay, DATA.firstDay, TODAY)).toEqual({
      fromDay: '2026-12-01',
      toDay: TODAY,
      days: 16,
    });
    expect(selectionDays(custom('2020-01-01', '2025-01-31'), DATA.lastDay, DATA.firstDay, TODAY)).toEqual({
      fromDay: '2024-11-24',
      toDay: '2025-01-31',
      days: 69,
    });
  });

  it('starts the custom picker with the days shown now', () => {
    expect(seedCustom({ fromDay: '2026-09-16', toDay: '2026-12-14', days: 90 }, TODAY)).toEqual({ fromDay: '2026-09-16', toDay: '2026-12-14' });
    expect(seedCustom({ fromDay: undefined, toDay: undefined, days: null }, TODAY)).toEqual({ fromDay: '2025-12-17', toDay: TODAY });
  });

  it('groups long ranges by week and month like the presets of the same length', () => {
    expect(autoAgg(1)).toBe('day');
    expect(autoAgg(120)).toBe('day');
    expect(autoAgg(121)).toBe('week');
    expect(autoAgg(800)).toBe('week');
    expect(autoAgg(801)).toBe('month');
    expect(autoAgg(null)).toBe('month');
    // a custom range of 89 days is grouped like "90 days", one of three years like "all"
    expect(autoAgg(selectionDays(custom('2025-02-01', '2025-04-30'), DATA.lastDay, DATA.firstDay, TODAY).days)).toBe('day');
    expect(autoAgg(selectionDays(custom('2025-01-01', '2025-12-31'), DATA.lastDay, DATA.firstDay, TODAY).days)).toBe('week');
    expect(autoAgg(selectionDays(custom('2020-01-01', TODAY), DATA.lastDay, '2022-01-01', TODAY).days)).toBe('month');
  });
});

describe('health range: what a page shows', () => {
  it('remembers presets and custom ranges, and ignores broken values', () => {
    for (const sel of [{ key: '1y' }, custom('2025-01-01', '2025-03-31')] as RangeSelection[]) {
      expect(decodeRange(encodeRange(sel))).toEqual(sel);
    }
    expect(decodeRange('1y')).toEqual({ key: '1y' }); // what earlier versions stored
    expect(decodeRange('3m')).toBeNull();
    expect(decodeRange('2025-03-31..2025-01-01')).toBeNull();
    expect(decodeRange('2025-01-01..2025-02-30')).toBeNull();
    expect(decodeRange('2025-01-01..2025-02-01..2025-03-01')).toBeNull();
    expect(decodeRange(42)).toBeNull();
    expect(decodeRange(null)).toBeNull();
  });

  it('takes the URL first, then the remembered range, then the default', () => {
    expect(rangeState(url('range=30d'), '2y', '1y', TODAY, DATA)).toEqual({ selection: { key: '30d' }, choice: '30d', invalid: null });
    expect(rangeState(url(''), '2y', '1y', TODAY, DATA)).toEqual({ selection: { key: '2y' }, choice: '2y', invalid: null });
    expect(rangeState(url(''), 'junk', '1y', TODAY, DATA)).toEqual({ selection: { key: '1y' }, choice: '1y', invalid: null });
    expect(rangeState(url('range=custom&from=2025-01-01&to=2025-03-31'), '2y', '1y', TODAY, DATA)).toEqual({
      selection: custom('2025-01-01', '2025-03-31'),
      choice: 'custom',
      invalid: null,
    });
  });

  it('keeps the charts on the remembered range while the URL has a custom range that cannot be shown', () => {
    expect(rangeState(url('range=custom&from=2025-03-31&to=2025-01-01'), '90d', '1y', TODAY, DATA)).toEqual({
      selection: { key: '90d' },
      choice: 'custom',
      invalid: { fromDay: '2025-03-31', toDay: '2025-01-01', error: 'order' },
    });
    expect(rangeState(url('range=custom&to=2025-01-01'), '2025-01-01..2025-01-31', '1y', TODAY, DATA)).toEqual({
      selection: custom('2025-01-01', '2025-01-31'),
      choice: 'custom',
      invalid: { fromDay: '', toDay: '2025-01-01', error: 'missing' },
    });
  });

  it('drops a remembered custom range without data (deleted since) for the default', () => {
    expect(rangeState(url(''), '2020-01-01..2020-12-31', '1y', TODAY, DATA).selection).toEqual({ key: '1y' });
    // while the data's days are still loading it stays
    expect(rangeState(url(''), '2020-01-01..2020-12-31', '1y', TODAY, null).selection).toEqual(custom('2020-01-01', '2020-12-31'));
  });
});
