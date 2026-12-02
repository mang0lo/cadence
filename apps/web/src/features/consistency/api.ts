/** Data hooks of the consistency feature. Query keys start with 'consistency' (invalidated after imports). */
import { infiniteQueryOptions, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type {
  CalendarResponse,
  ConsistencyOverview,
  ConsistencyPrefs,
  DayDetail,
  Goal,
  GoalCheckResult,
  GoalInput,
  GoalsResponse,
  ImportJob,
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
import { nextTrophyOffset, TROPHY_PAGE } from './lib';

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

/** The query behind useTrophy (`changing`: a job is queued or running, so the trophy's list can change meanwhile). */
export const trophyQuery = (key: string | undefined, changing = false) =>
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
    // query); a restored backup reloads the app. While a job runs, every batch it commits (an import, the recompute
    // after an update) can change the list before the job ends: coming back to the trophy then loads it again, so it
    // agrees with the Trophies page or the review it is opened from.
    staleTime: changing ? 0 : Infinity,
  });

/** A trophy and what counts for it, TROPHY_PAGE entries per page (`fetchNextPage` loads more). */
export function useTrophy(key: string | undefined) {
  // a job queued or running, from the list the app shell polls (useImportJobs): read at render without subscribing,
  // as it counts when the trophy is opened (a refetch on mount)
  const jobs = useQueryClient().getQueryData<ImportJob[]>(['core', 'import-jobs']);
  return useInfiniteQuery(trophyQuery(key, !!jobs?.some((j) => j.status === 'queued' || j.status === 'running')));
}

export function useYearReview(year: number | null) {
  return useApi<YearReview>(['consistency', 'year', year], year ? `/consistency/year/${year}` : '/consistency/year', {
    today: todayKey(),
  });
}

/** A week or month in review (`key` null: the latest finished one); without a period nothing is fetched. */
export function usePeriodReview(period: ReviewPeriod | null, key: string | null) {
  return useApi<PeriodReview>(['consistency', 'review', period, key], period ? '/consistency/review' : null, {
    period: period ?? undefined,
    key: key ?? undefined,
    today: todayKey(),
  });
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
