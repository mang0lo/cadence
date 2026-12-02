/** Data hooks of the consistency feature. Query keys start with 'consistency' (invalidated after imports). */
import { infiniteQueryOptions, useInfiniteQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import type {
  CalendarResponse,
  ConsistencyOverview,
  ConsistencyPrefs,
  DayDetail,
  Goal,
  GoalCheckResult,
  GoalInput,
  GoalsResponse,
  PeriodReview,
  PunchcardResponse,
  ReviewPeriod,
  SportCount,
  StreakSummary,
  TrophyDetail,
  YearReview,
} from '@cadence/shared';
import { api, useApi } from '@/lib/api';
import { todayKey } from '@/lib/time';
import { agreeingTrophyPages, nextTrophyOffset, TROPHY_PAGE } from './lib';
import { trophiesStaleTime } from './whatsNew';

export function useOverview() {
  return useApi<ConsistencyOverview>(['consistency', 'overview'], '/consistency/overview', { today: todayKey() });
}

export function useStreaks() {
  return useApi<StreakSummary>(['consistency', 'streaks'], '/consistency/streaks', { today: todayKey() });
}

export function useCalendar(range: { year: number } | { from: string; to: string } | { weeks: number } | null) {
  return useApi<CalendarResponse>(['consistency', 'calendar'], range ? '/consistency/calendar' : null, {
    ...(range ?? {}),
    today: todayKey(),
  });
}

export function useDayDetail(day: string | null) {
  return useApi<DayDetail>(['consistency', 'day', day], day ? `/consistency/day/${day}` : null);
}

export function usePunchcard(year: number | 'all') {
  return useApi<PunchcardResponse>(['consistency', 'punchcard'], '/consistency/punchcard', { year });
}

export function useGoals() {
  return useApi<GoalsResponse>(['consistency', 'goals'], '/consistency/goals', { today: todayKey() });
}

// in a small module of its own, which the app shell's What's new note imports
export { useTrophies } from './whatsNew';

/** The query behind useTrophy. */
export const trophyQuery = (key: string | undefined) =>
  infiniteQueryOptions({
    queryKey: ['consistency', 'trophy', key],
    queryFn: ({ pageParam, signal }) =>
      api.get<TrophyDetail>(`/consistency/trophies/${encodeURIComponent(key!)}`, { limit: TROPHY_PAGE, offset: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: nextTrophyOffset,
    enabled: !!key,
    // never another trophy's list while this one loads
    placeholderData: undefined,
    // Never stale by age: a refetch loads every page shown again, and each page replays the whole history on the
    // server. The list changes only with the data, and every change of it invalidates this key: the end of a job
    // (import, sync, rebuild; useImportJobs), a new name, sport or hidden flag of an activity (patchOutdates), a
    // setting the server computes with (the first day of the week; isStaleAfter), login and "Delete all data" (every
    // query); a restored backup reloads the app. Except while the trophies are provisional (the recompute after an
    // update; TrophyDetail.provisional): every batch it commits changes them, and the Trophies page and the reviews then
    // load again each time they are opened (trophiesStaleTime), so the trophy does too. An import changes the trophies
    // of those views only in its trophy step, so a list loaded before it stays until its end reloads every view.
    staleTime: (query) => (query.state.data?.pages.some((p) => p.provisional) ? 0 : Infinity),
  });

/**
 * Drops the loaded pages of a trophy's list that belong to another list than the first one (agreeingTrophyPages): a
 * reload loads the pages shown again one after another, and a change of the history between two of them (a batch of a
 * running job) leaves pages of two lists. Nothing happens while they agree or the query waits for a reload.
 */
export function keepAgreeingTrophyPages(client: QueryClient, key: string | undefined) {
  const { queryKey } = trophyQuery(key);
  const state = client.getQueryState(queryKey);
  if (!state?.data || state.isInvalidated) return;
  const kept = agreeingTrophyPages(state.data);
  if (kept !== state.data) client.setQueryData(queryKey, kept, { updatedAt: state.dataUpdatedAt });
}

/** A trophy and what counts for it, TROPHY_PAGE entries per page (`fetchNextPage` loads more). */
export function useTrophy(key: string | undefined) {
  const client = useQueryClient();
  const q = useInfiniteQuery(trophyQuery(key));
  // after a reload (a job's end, a visit while the trophies are provisional, Retry): only pages of one list
  useEffect(() => {
    if (!q.isFetching) keepAgreeingTrophyPages(client, key);
  }, [client, key, q.isFetching, q.data]);
  return q;
}

export function useYearReview(year: number | null) {
  return useApi<YearReview>(
    ['consistency', 'year', year],
    year ? `/consistency/year/${year}` : '/consistency/year',
    { today: todayKey() },
    { staleTime: (q) => trophiesStaleTime(q.state.data?.provisional) },
  );
}

/** A week or month in review (`key` null: the latest finished one); without a period nothing is fetched. */
export function usePeriodReview(period: ReviewPeriod | null, key: string | null) {
  return useApi<PeriodReview>(
    ['consistency', 'review', period, key],
    period ? '/consistency/review' : null,
    { period: period ?? undefined, key: key ?? undefined, today: todayKey() },
    { staleTime: (q) => trophiesStaleTime(q.state.data?.provisional) },
  );
}

/** The athlete's sports (for goal forms). */
export function useSports() {
  return useApi<SportCount[]>(['consistency', 'sports'], '/meta/sports');
}

/**
 * Goal and preference mutations. Each refreshes only what depends on it: goals and check marks feed the goals and the
 * consistency score (overview, basis 'goals'), the preferences only the score. Streaks, calendars, punchcard, day
 * details, trophies and the year review do not depend on either, so they are neither refetched nor dimmed.
 */
export function useConsistencyMutations() {
  const qc = useQueryClient();
  const refreshGoals = useCallback(
    () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['consistency', 'goals'] }),
        qc.invalidateQueries({ queryKey: ['consistency', 'overview'] }),
      ]),
    [qc],
  );
  return {
    createGoal: useCallback(async (g: GoalInput) => {
      const out = await api.post<Goal>('/consistency/goals', g);
      await refreshGoals();
      return out;
    }, [refreshGoals]),
    updateGoal: useCallback(async (id: number, patch: Partial<GoalInput>) => {
      const out = await api.patch<Goal>(`/consistency/goals/${id}`, patch);
      await refreshGoals();
      return out;
    }, [refreshGoals]),
    deleteGoal: useCallback(async (id: number) => {
      await api.delete(`/consistency/goals/${id}`);
      await refreshGoals();
    }, [refreshGoals]),
    /** Check a goal off by hand (or take the check mark back) — `day`: a day of the period, default the current one. */
    checkGoal: useCallback(async (id: number, done: boolean, day?: string) => {
      const out = await api.put<GoalCheckResult>(`/consistency/goals/${id}/check`, { done, day, today: todayKey() });
      await refreshGoals();
      return out;
    }, [refreshGoals]),
    setPrefs: useCallback(async (patch: Partial<ConsistencyPrefs>) => {
      const out = await api.put<ConsistencyPrefs>('/consistency/prefs', patch);
      await qc.invalidateQueries({ queryKey: ['consistency', 'overview'] });
      return out;
    }, [qc]),
  };
}
