/**
 * The trophies an import's What's new announced, as they are now: for the What's new card and the sidebar note of the
 * app shell, which imports this module (so it stays small and free of the feature's other code).
 */
import { useMemo } from 'react';
import type {
  Achievement,
  AchievementGroup,
  AchievementKind,
  AchievementTier,
  ImportHighlight,
  TrophiesResponse,
} from '@cadence/shared';
import { DEFAULT_STALE_MS, useApi } from '@/lib/api';
import { todayKey } from '@/lib/time';

/**
 * How long a response with trophies stays fresh: no time while they are provisional (the recompute after an update;
 * TrophiesResponse.provisional), so the Trophies page, the reviews and a trophy's page load again each time they are
 * opened and show the same; otherwise the app's default.
 */
export const trophiesStaleTime = (provisional: boolean | undefined): number => (provisional ? 0 : DEFAULT_STALE_MS);

/** The athlete's trophies (`enabled` false: nothing is loaded). */
export function useTrophies(enabled = true) {
  return useApi<TrophiesResponse>(
    ['consistency', 'trophies'],
    enabled ? '/consistency/trophies' : null,
    { today: todayKey() },
    { staleTime: (q) => trophiesStaleTime(q.state.data?.provisional) },
  );
}

/** A trophy of an import summary as the import stored it (earned then). */
function storedTrophy(h: ImportHighlight): Achievement {
  return {
    key: String(h.data.key),
    group: h.data.group as AchievementGroup,
    kind: h.data.kind as AchievementKind,
    tier: h.data.tier as AchievementTier,
    sport: (h.data.sport as string | null) ?? null,
    threshold: Number(h.data.threshold),
    name: (h.data.name as string | null) ?? null,
    progress: Number(h.data.threshold),
    earned: true,
    earnedDay: (h.data.earnedDay as string | null) ?? null,
    workout: h.workout ?? null,
    isNew: true,
  };
}

/**
 * The trophies of an import's highlights that still count. The summary is stored with the import and never revised,
 * but a later change of the history can take a trophy away again (the recompute after an update, an activity hidden
 * since) or move the day and the activity that earned it. With the current trophies only the ones still earned are
 * kept, with today's earned day and activity; without them (still loading, or not loaded) the trophies are the ones
 * the import stored.
 */
export function whatsNewTrophies(items: readonly ImportHighlight[], current?: readonly Achievement[]): Achievement[] {
  const now = current && new Map(current.map((a) => [a.key, a]));
  return items.flatMap((h) => {
    if (h.kind !== 'trophy') return [];
    const stored = storedTrophy(h);
    if (!now) return [stored];
    const a = now.get(stored.key);
    return a?.earned ? [{ ...a, isNew: true }] : [];
  });
}

/**
 * whatsNewTrophies with the athlete's current trophies, loaded only for highlights with a trophy (`null`: none). The
 * What's new card and the sidebar note both use it, so they show and count the same trophies. Trophies cached before
 * this tab saw the import end (`endSeenAt`, see WhatsNewProps) can lack the ones it earned: until they have loaded
 * again (the end of the import reloads every query), or when that failed, the import's own are shown. Trophies loaded
 * after it stay while they load again (a later job, a minute later) or when that fails.
 */
export function useWhatsNewTrophies(items: readonly ImportHighlight[] | null, endSeenAt = 0): Achievement[] {
  const q = useTrophies(!!items?.some((h) => h.kind === 'trophy'));
  const current = q.data && q.dataUpdatedAt > endSeenAt ? q.data.achievements : undefined;
  return useMemo(() => whatsNewTrophies(items ?? [], current), [items, current]);
}
