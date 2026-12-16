/**
 * Time range of the health pages with a range picker (heart, body, a metric): a preset (30 days … all, ending on the
 * latest data day) or a custom range of days. The range lives in the URL (`?range=90d`, `?range=custom&from=…&to=…`),
 * so a reload or a shared link shows the same days, and each page remembers the last one picked for visits without
 * one. Pure: the hook is `useRange` in ./hooks.
 */
import type { MetricAgg } from '@cadence/shared';
import { addDays, diffDays, todayKey } from '@/lib/time';
import type { ParamsPatch } from '@/lib/urlParams';

export type RangeKey = '30d' | '90d' | '6m' | '1y' | '2y' | 'all';

export const RANGE_KEYS: RangeKey[] = ['30d', '90d', '6m', '1y', '2y', 'all'];

/** A preset or a custom range: what the picker offers. */
export type RangeChoice = RangeKey | 'custom';

/** A range that can be shown: a preset, or the first and last day (inclusive) of a custom range. */
export type RangeSelection = { key: RangeKey } | { key: 'custom'; fromDay: string; toDay: string };

/** First and last day (inclusive) of a custom range, as typed: either may be empty or not a day. */
export interface CustomDays {
  fromDay: string;
  toDay: string;
}

const RANGE_DAYS: Record<RangeKey, number | null> = {
  '30d': 30,
  '90d': 90,
  '6m': 183,
  '1y': 365,
  '2y': 730,
  all: null,
};

export const isRangeKey = (v: unknown): v is RangeKey => typeof v === 'string' && (RANGE_KEYS as string[]).includes(v);

/** `YYYY-MM-DD` when it is a real calendar day, else null. */
export const validDay = (raw: string | null | undefined): string | null =>
  raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && addDays(raw, 0) === raw ? raw : null;

export interface DayRange {
  fromDay: string | undefined;
  toDay: string | undefined;
  /** Number of days covered (null while the data range is unknown). */
  days: number | null;
}

/** Resolve a range preset against the data (`asOf` = latest data day). */
export function resolveRange(
  range: RangeKey,
  asOf: string | null | undefined,
  firstDay: string | null | undefined,
  today = todayKey(),
): DayRange {
  const to = asOf ?? today;
  const n = RANGE_DAYS[range];
  const from = n === null ? (firstDay ?? undefined) : addDays(to, -(n - 1));
  const clipped = from && firstDay && from < firstDay ? firstDay : from;
  return { fromDay: clipped, toDay: to, days: clipped ? diffDays(clipped, to) + 1 : null };
}

/**
 * Days a selection shows. Presets end on the latest data day; a custom range keeps its days, except that it starts no
 * earlier than the data (like the presets: days before the first record would only be empty periods).
 */
export function selectionDays(
  sel: RangeSelection,
  asOf: string | null | undefined,
  firstDay: string | null | undefined,
  today = todayKey(),
): DayRange {
  if (sel.key !== 'custom') return resolveRange(sel.key, asOf, firstDay, today);
  const from = firstDay && sel.fromDay < firstDay && sel.toDay >= firstDay ? firstDay : sel.fromDay;
  return { fromDay: from, toDay: sel.toDay, days: diffDays(from, sel.toDay) + 1 };
}

/** Why a custom range cannot be shown. */
export type RangeError = 'missing' | 'order' | 'future' | 'noData';

/** The days the data covers (from the health meta); unknown while it loads. */
export interface DataDays {
  firstDay: string | null;
  lastDay: string | null;
}

/**
 * The last day a custom range may end on: today, or the latest data day when that is later (data recorded in a zone
 * ahead of the browser's).
 */
export const lastAllowedDay = (today: string, data?: DataDays | null): string =>
  data?.lastDay && data.lastDay > today ? data.lastDay : today;

/**
 * Checks a custom range: both days must be calendar days (`missing`), the start not after the end (`order`), the end
 * not in the future (`future`), and, once the data's days are known, some of them inside the range (`noData`).
 */
export function checkCustomRange(r: CustomDays, today: string, data?: DataDays | null): RangeError | null {
  const from = validDay(r.fromDay);
  const to = validDay(r.toDay);
  if (!from || !to) return 'missing';
  if (from > to) return 'order';
  if (to > lastAllowedDay(today, data)) return 'future';
  if (data && ((data.firstDay && to < data.firstDay) || (data.lastDay && from > data.lastDay))) return 'noData';
  return null;
}

/** What the URL asks for: null without a (known) `range`; a custom range keeps its raw days so a broken one can be corrected. */
export function readRangeParams(params: URLSearchParams): { key: RangeKey } | ({ key: 'custom' } & CustomDays) | null {
  const key = params.get('range');
  if (key === 'custom') return { key, fromDay: params.get('from') ?? '', toDay: params.get('to') ?? '' };
  return isRangeKey(key) ? { key } : null;
}

/** The URL patch of a selection (a preset drops the custom days). */
export function rangePatch(sel: RangeSelection): ParamsPatch {
  return sel.key === 'custom'
    ? { range: 'custom', from: sel.fromDay, to: sel.toDay }
    : { range: sel.key, from: null, to: null };
}

/** A selection as the page remembers it: the preset's key, or `YYYY-MM-DD..YYYY-MM-DD`. */
export const encodeRange = (sel: RangeSelection): string => (sel.key === 'custom' ? `${sel.fromDay}..${sel.toDay}` : sel.key);

/** A remembered selection; null when it is none (an older or broken value). */
export function decodeRange(raw: unknown): RangeSelection | null {
  if (isRangeKey(raw)) return { key: raw };
  if (typeof raw !== 'string') return null;
  const [from, to, rest] = raw.split('..');
  const fromDay = validDay(from);
  const toDay = validDay(to);
  return rest === undefined && fromDay && toDay && fromDay <= toDay ? { key: 'custom', fromDay, toDay } : null;
}

export interface RangeState {
  /** The range the charts show. */
  selection: RangeSelection;
  /** What the picker shows as chosen: the URL's choice, also when it is a custom range that cannot be shown. */
  choice: RangeChoice;
  /** The URL's custom range when it cannot be shown, with the reason; the charts show `selection` meanwhile. */
  invalid: (CustomDays & { error: RangeError }) | null;
}

/**
 * The range of a page: the URL's when it has one, else the remembered one, else the page's default preset. A custom
 * range that cannot be shown (a hand-edited link, data deleted since) leaves the charts on the remembered or default
 * range; the URL's one is reported as `invalid` so the picker can show what is wrong with it.
 */
export function rangeState(
  url: ReturnType<typeof readRangeParams>,
  stored: unknown,
  initial: RangeKey,
  today: string,
  data?: DataDays | null,
): RangeState {
  const remembered = decodeRange(stored);
  const fallback: RangeSelection =
    remembered && (remembered.key !== 'custom' || !checkCustomRange(remembered, today, data)) ? remembered : { key: initial };
  if (!url) return { selection: fallback, choice: fallback.key, invalid: null };
  if (url.key !== 'custom') return { selection: url, choice: url.key, invalid: null };
  const error = checkCustomRange(url, today, data);
  if (!error) return { selection: url, choice: 'custom', invalid: null };
  return { selection: fallback, choice: 'custom', invalid: { fromDay: url.fromDay, toDay: url.toDay, error } };
}

/** The custom range the picker starts with: the days the charts show now (a year up to today while they are unknown). */
export function seedCustom(shown: DayRange, today: string): CustomDays {
  const toDay = shown.toDay ?? today;
  return { fromDay: shown.fromDay ?? addDays(toDay, -364), toDay };
}

/** Grouping of a bar chart over `days` days (null = the whole history, length still unknown): days, weeks, months. */
export function autoAgg(days: number | null): MetricAgg {
  if (days === null) return 'month';
  if (days <= 120) return 'day';
  return days <= 800 ? 'week' : 'month';
}
