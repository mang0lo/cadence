/**
 * The trophies of an import's What's new as they are now (features/consistency/whatsNew.ts), on the card and in the
 * count of the sidebar note (summaryCounts, features/platform/whatsNewState.ts). The summary is stored with the import
 * and never revised, but a later change of the history can take a trophy away or move the day and the activity that
 * earned it: the recompute after the update that stopped counting lift rides as climbing, or an activity hidden since.
 */
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type { Achievement, ImportHighlight, ImportSummary, TrophiesResponse } from '@cadence/shared';
import WhatsNewTrophies from '@/features/consistency/components/WhatsNewTrophies';
import { messages as consistencyMessages } from '@/features/consistency/messages';
import { whatsNewTrophies } from '@/features/consistency/whatsNew';
import { summaryCounts } from '@/features/platform/whatsNewState';
import { apiQuery, queryClient as appClient } from '@/lib/api';
import { I18nProvider } from '@/lib/i18n';
import { commonMessages } from '@/lib/messages';
import { SettingsProvider } from '@/lib/settings';
import { todayKey } from '@/lib/time';

const lastRun = { id: 41, name: 'Last run', sport: 'alpine_ski', startTs: 1_768_816_800, tzMin: 60 };
const skiDay = { id: 57, name: 'Ski day', sport: 'alpine_ski', startTs: 1_764_410_400, tzMin: 60 };

/** A trophy highlight as the import stored it in its summary. */
const highlight = (a: Pick<Achievement, 'key' | 'group' | 'kind' | 'sport' | 'threshold'>, earnedDay: string, workout: typeof skiDay) =>
  ({
    feature: 'consistency',
    kind: 'trophy',
    workoutId: workout.id,
    workout,
    data: { key: a.key, group: a.group, kind: a.kind, tier: 'gold', sport: a.sport, threshold: a.threshold, name: null, earnedDay },
  }) satisfies ImportHighlight;

const climbed = { key: 'elevation.50000', group: 'climbing', kind: 'elevation', sport: null, threshold: 50_000 } as const;
const alpine = { key: 'sport_distance.alpine_ski.100000', group: 'distance', kind: 'sport_distance', sport: 'alpine_ski', threshold: 100_000 } as const;
// the last import before the update announced both: the climbing only came from the lift rides
const items = [highlight(climbed, '2026-11-29', skiDay), highlight(alpine, '2026-01-19', lastRun)];

/** The trophies after the update: the climbing is no longer earned, the 100 km a few days later. */
const later: Achievement = { ...alpine, tier: 'gold', name: null, progress: 104_000, earned: true, earnedDay: '2026-01-25', workout: { ...lastRun, id: 44 }, isNew: false };
const current: Achievement[] = [
  { ...climbed, tier: 'gold', name: null, progress: 27_400, earned: false, earnedDay: null, workout: null, isNew: false },
  later,
];

describe("trophies of an import's What's new", () => {
  it('are the ones still earned now, with the day and activity that earn them now', () => {
    const shown = whatsNewTrophies(items, current);
    expect(shown.map((a) => a.key)).toEqual([alpine.key]);
    expect(shown[0]).toMatchObject({ earned: true, earnedDay: '2026-01-25', workout: { id: 44 }, tier: 'gold' });
  });

  it('are the ones the import stored while the current trophies load', () => {
    const shown = whatsNewTrophies(items, undefined);
    expect(shown.map((a) => [a.key, a.earned, a.earnedDay, a.workout?.id])).toEqual([
      [climbed.key, true, '2026-11-29', 57],
      [alpine.key, true, '2026-01-19', 41],
    ]);
  });

  it('leave out a trophy the athlete no longer has (no activity of its sport left)', () => {
    expect(whatsNewTrophies(items, [later]).map((a) => a.key)).toEqual([alpine.key]);
    expect(whatsNewTrophies(items, [])).toEqual([]);
    // highlights of other kinds are no trophies
    expect(whatsNewTrophies([{ feature: 'consistency', kind: 'other', workoutId: null, data: {} }], current)).toEqual([]);
  });

  it('are counted in the sidebar note as on the card', () => {
    const summary: ImportSummary = {
      count: 3,
      initial: false,
      sports: [],
      fromDay: '2026-11-29',
      toDay: '2026-11-29',
      latest: [],
      highlights: [{ feature: 'activities', kind: 'record', workoutId: 57, data: { rank: 1 } }, ...items],
    };
    // while the current trophies load: the import's own
    expect(summaryCounts(summary)).toEqual({ records: 1, trophies: 2 });
    expect(summaryCounts(summary, whatsNewTrophies(summary.highlights, undefined))).toEqual({ records: 1, trophies: 2 });
    // then the ones the card shows
    expect(summaryCounts(summary, whatsNewTrophies(summary.highlights, current))).toEqual({ records: 1, trophies: 1 });
  });
});

describe("What's new card", () => {
  /** `endSeenAt`: when the tab saw the import end (WhatsNewProps); 0, as for an import that ended before the app loaded. */
  const render = (client: QueryClient, endSeenAt = 0) =>
    renderToStaticMarkup(
      h(
        QueryClientProvider,
        { client },
        h(
          SettingsProvider,
          null,
          h(I18nProvider, {
            lang: 'en',
            namespaces: { common: commonMessages, consistency: consistencyMessages },
            children: h(MemoryRouter, null, h(WhatsNewTrophies, { items, endSeenAt })),
          }),
        ),
      ),
    );
  const links = (html: string) => [...html.matchAll(/href="\/trophies\/([^"]+)"/g)].map((m) => decodeURIComponent(m[1]!));

  it('shows only the trophies still earned once the current trophies are there', () => {
    const client = new QueryClient({ defaultOptions: appClient.getDefaultOptions() });
    const trophies = { achievements: current } as TrophiesResponse;
    client.setQueryData(['consistency', 'trophies', { today: todayKey() }], trophies);
    const html = render(client);
    expect(links(html)).toEqual([alpine.key]);
    expect(html).toContain('1 new trophy');
  });

  it('shows the trophies of the import while the current ones load', () => {
    const html = render(new QueryClient({ defaultOptions: appClient.getDefaultOptions() }));
    expect(links(html)).toEqual([climbed.key, alpine.key]);
  });

  // when the tab saw the import end; the trophies were cached a second before it or after it
  const endSeenAt = 1_764_500_000_000;
  // loaded while the import ran (or before it): the trophies it earned were not earned yet
  const before = current.map((a) => ({ ...a, earned: false, earnedDay: null, workout: null }));

  it('shows the trophies of the import while the current ones load again after it, not the ones from before it', () => {
    const client = new QueryClient({ defaultOptions: appClient.getDefaultOptions() });
    const loaded = { achievements: before } as TrophiesResponse;
    client.setQueryData(['consistency', 'trophies', { today: todayKey() }], loaded, { updatedAt: endSeenAt - 1_000 });
    // the end of the import reloads every query (useImportJobs)
    void client.invalidateQueries();
    const html = render(client, endSeenAt);
    expect(links(html)).toEqual([climbed.key, alpine.key]);
    expect(html).toContain('2 new trophies');
  });

  it('keeps the trophies loaded after the import while they load again (a later job, a minute later)', () => {
    const client = new QueryClient({ defaultOptions: appClient.getDefaultOptions() });
    const loaded = { achievements: current } as TrophiesResponse;
    client.setQueryData(['consistency', 'trophies', { today: todayKey() }], loaded, { updatedAt: endSeenAt + 1_000 });
    void client.invalidateQueries();
    const html = render(client, endSeenAt);
    expect(links(html)).toEqual([alpine.key]);
    expect(html).toContain('1 new trophy');
  });

  it('shows the trophies of the import when the current ones could not be loaded again, else the ones loaded after it', async () => {
    const refused = () => new Response('{}', { status: 409, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', async () => refused());
    try {
      const params = { today: todayKey() };
      const query = apiQuery<TrophiesResponse>(['consistency', 'trophies'], '/consistency/trophies', params);
      const cases: [string, Achievement[], number, string[]][] = [
        ['from before the import', before, endSeenAt - 1_000, [climbed.key, alpine.key]],
        ['from after the import', current, endSeenAt + 1_000, [alpine.key]],
      ];
      for (const [cached, achievements, updatedAt, shown] of cases) {
        const client = new QueryClient({ defaultOptions: appClient.getDefaultOptions() });
        client.setQueryData(query.queryKey, { achievements } as TrophiesResponse, { updatedAt });
        await expect(client.fetchQuery({ ...query, staleTime: 0 })).rejects.toThrow();
        expect(links(render(client, endSeenAt)), cached).toEqual(shown);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
