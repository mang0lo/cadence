import { useCallback, useEffect, useMemo } from 'react';
import type { DailyMetric, HealthMeta, RecordTypeInfo } from '@cadence/shared';
import { useApi } from '@/lib/api';
import { useStoredState } from '@/lib/storage';
import { todayKey } from '@/lib/time';
import { useUrlParams } from '@/lib/urlParams';
import { APPLE_METRICS } from './identifiers';
import {
  encodeRange,
  rangePatch,
  rangeState,
  readRangeParams,
  selectionDays,
  validDay,
  type DataDays,
  type RangeKey,
  type RangeSelection,
} from './range';

/** Latest data day, first data day, sleep goal … — anchors all "last N days" ranges to the data, not to today. */
export function useHealthMeta() {
  return useApi<HealthMeta>(['health', 'meta'], '/health/meta', undefined, { staleTime: 30_000 });
}

/**
 * daily_metrics keys of resting HR, HRV, VO₂max, steps and heart rate: Apple's or COROS' (Settings → My watch), as the
 * server reads them — use these instead of hard-coded HealthKit identifiers. `ready` is false while the meta loads
 * (the keys are Apple's until then).
 */
export function useHeartMetrics(): HealthMeta['metrics'] & { ready: boolean } {
  const meta = useHealthMeta();
  return { ...(meta.data?.metrics ?? APPLE_METRICS), ready: !meta.isLoading };
}

/** Record types of the athlete (core endpoint) – tells which metrics exist at all. */
export function useRecordTypes() {
  return useApi<RecordTypeInfo[]>(['health', 'types'], '/metrics/types', undefined, { staleTime: 60_000 });
}

/** Several daily_metrics series; keyed by metric. */
export function useDaily(metrics: string[], fromDay?: string, toDay?: string, enabled = true) {
  return useApi<Record<string, DailyMetric[]>>(
    ['health', 'daily', metrics.join(',')],
    enabled && metrics.length ? '/health/daily' : null,
    { metrics: metrics.join(','), fromDay, toDay },
  );
}

export { validDay };

/**
 * The day a day picker shows, kept in the URL (`?day=`, replacing the history entry) so it can be linked. `day` is
 * always the requested day, never the day of a response that may still be the previous one: pages compare the two to
 * dim what is still loading. Without `?day=` (or when it is `defaultDay`) the day is `defaultDay`; `picked` is the
 * day from the URL only.
 */
export function useDayParam(defaultDay: string | null) {
  const [params, patch] = useUrlParams();
  const picked = validDay(params.get('day'));
  const setDay = useCallback((day: string) => patch({ day: day === defaultDay ? null : day }), [patch, defaultDay]);
  return { day: picked ?? defaultDay, picked, setDay };
}

export { RANGE_KEYS, resolveRange, type DayRange, type RangeKey } from './range';

/**
 * The time range of a page (`storageKey`: heart, body, metric) with its picker state: the URL's range (`?range=`,
 * `from`, `to`), else the one last picked on this page, else `initial`; the range shown is always written into the URL.
 * `fromDay` / `toDay` / `days` are the days the charts show; `setRange` puts a range into the URL (replacing the
 * history entry) and remembers it.
 */
export function useRange(storageKey: string, initial: RangeKey) {
  const [stored, setStored] = useStoredState<string>(`health.${storageKey}.range`, initial);
  const [params, patch] = useUrlParams();
  const meta = useHealthMeta();
  const today = todayKey();
  const asOf = meta.data?.asOf ?? null;
  const firstDay = meta.data?.firstDay ?? null;
  // the data's days are known once the meta has loaded; until then a custom range is only checked for itself
  const loaded = !!meta.data;
  const data = useMemo<DataDays | null>(() => (loaded ? { firstDay, lastDay: asOf } : null), [loaded, firstDay, asOf]);
  // `params` is a new object only when the address changed
  const url = useMemo(() => readRangeParams(params), [params]);
  const state = useMemo(() => rangeState(url, stored, initial, today, data), [url, stored, initial, today, data]);
  const bounds = useMemo(() => selectionDays(state.selection, asOf, firstDay, today), [state.selection, asOf, firstDay, today]);
  // an address without a range (the sidebar, an older link) gets the one shown, so the link can be shared as it is;
  // only once the data's days are known, which may still reject a remembered custom range
  useEffect(() => {
    if (loaded && !url) patch(rangePatch(state.selection));
  }, [loaded, url, state.selection, patch]);
  const setRange = useCallback(
    (sel: RangeSelection) => {
      setStored(encodeRange(sel));
      patch(rangePatch(sel));
    },
    [setStored, patch],
  );
  return { ...state, range: state.selection.key, setRange, meta, today, data, ...bounds };
}

export type RangeControl = ReturnType<typeof useRange>;
